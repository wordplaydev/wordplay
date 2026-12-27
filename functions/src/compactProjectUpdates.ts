import { FieldPath, getFirestore } from 'firebase-admin/firestore';
import {
    chunked,
    nextCursor,
    settledByProject,
    SweepChunk,
    SweepPage,
    type SweptUpdate,
} from './updateSweep.js';

/**
 * Scheduled compaction of per-project realtime CRDT updates.
 *
 * Background — what a CRDT is, in two paragraphs:
 *   Wordplay's live coediting uses a Conflict-free Replicated Data Type
 *   from the Yjs library. Each collaborator's browser holds a local Y.Doc
 *   that contains a Y.Text per source file. When someone types, their
 *   Y.Doc emits a small binary "update" describing the change in a
 *   commutative way: applying updates in any order on any replica
 *   produces the same final document. That mathematical property is what
 *   lets us merge concurrent edits from two devices without a central
 *   coordinator and without "last write wins" clobbering.
 *
 *   The transport from one browser to another is Firestore: each update
 *   is appended as a doc under `projects/{id}/updates/{updateId}`, and
 *   every collaborator subscribes to that subcollection. Subscribing
 *   browsers apply each remote update to their local Y.Doc as it arrives
 *   (Y.applyUpdateV2). The catch is that this subcollection grows
 *   unboundedly — every keystroke is a doc. Without periodic compaction,
 *   it would inflate Firestore costs and slow down new-collaborator
 *   load (every new joiner would have to download every keystroke ever
 *   made).
 *
 * What this function does:
 *   It walks every update document in the database in path order, a
 *   page at a time, resuming from a stored cursor (see updateSweep.ts
 *   for why). For each project in a page whose updates have settled, we:
 *     1) Read the project's current `crdt` snapshot (the merged binary
 *        Yjs state we last wrote to the parent doc, base64-encoded).
 *     2) Take that project's update docs from the page.
 *     3) Apply the snapshot and each update into a fresh Y.Doc — Yjs's
 *        commutativity guarantees this produces the same merged state
 *        every collaborator already sees in their own browser.
 *     4) Encode the merged state as a new snapshot, write it back to the
 *        project doc, and delete the consumed update docs in the same
 *        transaction, so a partial failure leaves no orphans and a save
 *        that lands between the read and the write is not overwritten.
 *
 * Concurrency: new updates that arrive *during* compaction stay in the
 * subcollection — we only delete the exact doc IDs we read. Browsers'
 * Y.Docs converge regardless, because Yjs's merge is commutative and
 * idempotent: re-applying a snapshot that already incorporates a given
 * update is a no-op for the doc's state.
 */

/** Where the walk's position is kept between runs. Server-only: no rule
 *  mentions it, so no client can read or write it. */
const CursorDocument = 'sweeps/projectUpdates';

/** How long one run keeps walking. Well inside the function's timeout, so a
 *  run stops between pages and never mid-project. */
const RunBudgetMs = 5 * 60 * 1000;

/**
 * Base64 → Uint8Array. Functions run on Node, so `Buffer` is always
 * available — we don't need the browser fallback used in the client copy
 * of these helpers (see src/db/projects/ProjectCRDT.ts).
 */
function decode(b64: string): Uint8Array {
    return new Uint8Array(Buffer.from(b64, 'base64'));
}

function encode(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString('base64');
}

export type CompactionReport = {
    pages: number;
    projects: number;
    merged: number;
    orphaned: number;
    failed: number;
    wrapped: boolean;
};

export default async function compactProjectUpdates(
    now: number = Date.now(),
): Promise<CompactionReport> {
    const db = getFirestore();
    const cursorRef = db.doc(CursorDocument);
    const stored = (await cursorRef.get()).data()?.after;
    let cursor: string | null = typeof stored === 'string' ? stored : null;

    const report: CompactionReport = {
        pages: 0,
        projects: 0,
        merged: 0,
        orphaned: 0,
        failed: 0,
        wrapped: false,
    };
    const started = Date.now();

    while (Date.now() - started < RunBudgetMs) {
        // Path order across every project's log. The cursor is a full
        // document path, which is what a collection-group query orders by.
        let query = db
            .collectionGroup('updates')
            .orderBy(FieldPath.documentId())
            .limit(SweepPage);
        if (cursor !== null) query = query.startAfter(db.doc(cursor));
        const snapshot = await query.get();

        const bytes = new Map<string, unknown>();
        const page: SweptUpdate[] = snapshot.docs.map((update) => {
            const data = update.data();
            bytes.set(update.ref.path, data.bytes);
            return {
                path: update.ref.path,
                sentAt:
                    typeof data.sentAt === 'number' ? data.sentAt : undefined,
            };
        });
        report.pages++;

        for (const [projectID, paths] of settledByProject(page, now)) {
            report.projects++;
            for (const chunk of chunked(paths, SweepChunk))
                try {
                    const outcome = await compactChunk(
                        db,
                        projectID,
                        chunk,
                        bytes,
                    );
                    report.merged += outcome.merged;
                    report.orphaned += outcome.orphaned;
                } catch (err) {
                    // One project's failure (a snapshot grown past the
                    // document limit, most likely) must not stop the walk.
                    report.failed++;
                    console.error(
                        `compactProjectUpdates: project ${projectID} failed`,
                        err,
                    );
                }
        }

        // Saved after every page, so a run that is cut off loses one page of
        // progress and repeats nothing harmful: merging is idempotent.
        cursor = nextCursor(page, SweepPage);
        await cursorRef.set({ after: cursor, at: now });
        if (cursor === null) {
            report.wrapped = true;
            break;
        }
    }

    console.log('compactProjectUpdates', JSON.stringify(report));
    return report;
}

/**
 * Fold some of one project's updates into its snapshot and delete them, in
 * one transaction. For a project that no longer exists, only delete them.
 */
async function compactChunk(
    db: FirebaseFirestore.Firestore,
    projectID: string,
    paths: readonly string[],
    bytes: ReadonlyMap<string, unknown>,
): Promise<{ merged: number; orphaned: number }> {
    const projectRef = db.collection('projects').doc(projectID);
    // Loaded on use: every function's cold start runs index.ts, and only
    // this sweep merges updates.
    const Y = await import('yjs');
    return db.runTransaction(async (transaction) => {
        const project = await transaction.get(projectRef);
        if (!project.exists) {
            for (const path of paths) transaction.delete(db.doc(path));
            return { merged: 0, orphaned: paths.length };
        }

        // Build the merged state by applying the existing snapshot plus the
        // updates into a fresh Y.Doc. Commutativity and idempotency of update
        // application guarantee the state every browser already sees.
        const doc = new Y.Doc();
        const prior: unknown = project.data()?.crdt;
        // A project with no snapshot has never been saved from a live
        // session, and its updates were written against a document seeded in
        // someone's browser from its text. They cannot be replayed here, so
        // they stay until a client saves a snapshot that holds them.
        if (typeof prior !== 'string' || prior.length === 0)
            return { merged: 0, orphaned: 0 };
        Y.applyUpdateV2(doc, decode(prior));

        const consumed: string[] = [];
        for (const path of paths) {
            const update = bytes.get(path);
            // Not an update at all: nothing to keep.
            if (typeof update !== 'string' || update.length === 0) {
                consumed.push(path);
                continue;
            }
            try {
                Y.applyUpdateV2(doc, decode(update));
                consumed.push(path);
            } catch (err) {
                // A single corrupt update shouldn't poison the rest; leave
                // it in place so a human can investigate.
                console.error(`compactProjectUpdates: bad update ${path}`, err);
            }
        }
        if (consumed.length === 0) return { merged: 0, orphaned: 0 };

        const merged = encode(Y.encodeStateAsUpdateV2(doc));
        // Only when it changed: a write to a project is delivered to
        // everyone listening to the gallery it is in.
        if (merged !== prior) transaction.update(projectRef, { crdt: merged });
        for (const path of consumed) transaction.delete(db.doc(path));
        return { merged: consumed.length, orphaned: 0 };
    });
}
