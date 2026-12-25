import { Domain } from '#db/Domains.ts';
import { z } from 'zod';
import { FirebaseError } from 'firebase/app';
import {
    addDoc,
    collection,
    doc,
    onSnapshot,
    writeBatch,
    type Firestore,
    type Unsubscribe,
} from 'firebase/firestore';
import { nextPublishRetryDelay } from '#db/projects/saveRetry.ts';
import * as Y from 'yjs';
import ProjectCRDT, {
    base64ToBytes,
    bytesToBase64,
} from '#db/projects/ProjectCRDT.ts';

/** How long keystrokes are gathered into one update document. It was 200ms,
 *  five writes a second per typist; a second still reads as live to someone
 *  watching, and is a fifth of the writes. */
export const UPDATE_DEBOUNCE_MS = 1_000;

/** The most update documents one session deletes when it is the last to
 *  leave; the scheduled sweep takes whatever is beyond this. */
const MAX_LOG_CLEANUP = 2_000;

/** Firestore's limit on writes in one batch is 500. */
const CLEANUP_BATCH = 400;

/** Schema for one update doc inside `projects/{id}/updates/{updateId}`. */
const UpdateDocSchema = z.object({
    /** Base64 of the binary Yjs update bytes. */
    bytes: z.string(),
    /** Writer ID — used to filter own writes when re-reading the
     *  subcollection (the local Y.Doc has already applied them). */
    writer: z.string(),
    /** Monotonic counter from the writer's session, useful for ordering
     *  ties on identical server timestamps. */
    seq: z.number(),
    /** ms-since-epoch from the writer at publish time. */
    sentAt: z.number(),
});
type UpdateDoc = z.infer<typeof UpdateDocSchema>;

/**
 * Realtime synchronization between a local ProjectCRDT and a Firestore
 * subcollection of update docs. Each local Y.Doc update is debounced and
 * appended as a new doc to `projects/{id}/updates`. Each remote doc is
 * applied to the local Y.Doc, filtered by writer to avoid re-applying
 * the local replica's own writes.
 *
 * Lifecycle is managed by ProjectsDatabase: created when CRDT activates,
 * stopped when CRDT deactivates or the project is deleted.
 */
export default class YjsFirestoreProvider {
    private readonly db: Firestore;
    private readonly projectID: string;
    private readonly crdt: ProjectCRDT;
    private readonly writer: string;

    private unsubscribe: Unsubscribe | undefined = undefined;
    private pendingUpdates: Uint8Array[] = [];
    private flushTimer: ReturnType<typeof setTimeout> | undefined = undefined;
    private seqCounter = 0;
    private stopped = false;
    private paused = false;

    /** Whether anyone else is editing this project now. Updates are published
     *  only while someone is: each save already puts the merged document in
     *  the project itself, which is how an editor who arrives later, or
     *  another device of the same person, catches up. The log only makes an
     *  edit reach someone *present* sooner, so writing it for nobody was a
     *  document per second of typing that nothing ever read. */
    private audience = false;

    /** Whether anything was typed with nobody here, and so never published. */
    private unsent = false;

    /** Consecutive failed publishes, for the backoff. */
    private failures = 0;

    /** Every update document this session has seen, its own included: all are
     *  in its copy of the document, so once that copy is saved they are
     *  redundant and the last editor to leave may delete them. */
    private seen: Set<string> = new Set();

    /** True when this provider may publish local edits. Set at
     *  construction from the caller's editability check (owner or
     *  collaborator per `firestore.rules`). When false, the local→remote
     *  update handler is never attached and `flush` is a no-op, so a
     *  viewer/commenter session never produces an addDoc that Firestore
     *  rules would reject. The snapshot listener still runs so the user
     *  sees peers' edits — read access is granted to the broader
     *  read-allowed set (commenters, viewers, mods) by the rule. */
    private readonly mayWrite: () => boolean;

    /** Defense-in-depth flag set when a publish actually returns
     *  `permission-denied`. The constructor-time `writable` check is the
     *  primary gate, but session-level changes (a collaborator removed
     *  mid-session, an auth-token refresh that resets claims, a clock
     *  skew between client and rule evaluation) can still race past it.
     *  Once Firestore says no, drop further publishes silently rather
     *  than retrying each one — that's the path that used to spam the
     *  console. */
    private writeForbidden = false;

    /** Update bytes we just published — used to skip re-applying our own
     *  writes when they come back through the snapshot listener. */
    private ownDocIDs: Set<string> = new Set();

    /** Optional callback to force-refresh the auth token. Used when a
     *  `writable=true` session hits a single permission-denied, which is
     *  almost always a stale Firebase Auth token rather than a real
     *  permission change (the rule check passed at construction). One
     *  refresh + retry recovers transparently; a second failure marks
     *  the provider terminally write-forbidden as before. Optional so
     *  test stubs and read-only sessions can omit it. */
    private readonly refreshAuth: (() => Promise<void>) | undefined;

    /** Surface otherwise-silent live-sync failures to the owner. Called when the
     *  remote-update listener errors (so a connectivity drop can flip the
     *  offline/save-status indicator) and when publishing becomes terminally
     *  write-forbidden (so the user learns their live edits aren't reaching
     *  peers). Optional so test stubs / read-only sessions can omit them. */
    private readonly onSyncError: ((error: unknown) => void) | undefined;
    private readonly onWriteForbidden: (() => void) | undefined;

    /** Latch: only the first permission-denied of the session triggers
     *  a token refresh. If the retry also fails, or a later flush hits
     *  a second permission-denied, we accept the verdict and stop. */
    private authRefreshAttempted = false;

    constructor(
        db: Firestore,
        projectID: string,
        crdt: ProjectCRDT,
        writer: string,
        writable: boolean | (() => boolean) = true,
        refreshAuth?: () => Promise<void>,
        onSyncError?: (error: unknown) => void,
        onWriteForbidden?: () => void,
    ) {
        this.db = db;
        this.projectID = projectID;
        this.crdt = crdt;
        this.writer = writer;
        this.mayWrite =
            typeof writable === 'function' ? writable : () => writable;
        this.refreshAuth = refreshAuth;
        this.onSyncError = onSyncError;
        this.onWriteForbidden = onWriteForbidden;
        this.attach();
    }

    private attach(): void {
        // Local → remote: queue every non-remote Y.Doc update for
        // publish, but only when this session is allowed to write.
        // Read-only sessions (viewers, commenters, anonymous, unhydrated
        // auth) skip the listener entirely — Firestore would reject
        // every addDoc anyway, so producing the events would just spam
        // the console and burn quota.
        // Asked at each edit, not once here: a project read from this device
        // is often open before sign-in has settled, and a session judged
        // read-only at that instant never published for as long as it lasted.
        const yDoc = this.getYDoc();
        const updateHandler = (update: Uint8Array, origin: unknown): void => {
            if (origin === 'remote') return;
            if (this.stopped) return;
            // Nobody to send it to. Remembered, so that whoever arrives next
            // is sent the whole document: they may have loaded the project
            // before the save that holds this edit.
            if (!this.audience) {
                this.unsent = true;
                return;
            }
            if (!this.mayWrite()) return;
            this.pendingUpdates.push(update);
            this.scheduleFlush();
        };
        // V2 format throughout — the encode/apply/merge calls
        // below are all V2, so we must listen on `updateV2` not
        // `update`. See the comment in ProjectCRDT's constructor
        // for the RangeError this mismatch produces.
        yDoc.on('updateV2', updateHandler);
        this.detachLocal = () => yDoc.off('updateV2', updateHandler);

        // Remote → local: subscribe to the updates subcollection.
        this.unsubscribe = onSnapshot(
            collection(this.db, Domain.Projects, this.projectID, 'updates'),
            (snapshot) => {
                for (const change of snapshot.docChanges()) {
                    const id = change.doc.id;
                    if (change.type === 'removed') this.seen.delete(id);
                    if (change.type !== 'added') continue;
                    this.seen.add(id);
                    if (this.ownDocIDs.has(id)) {
                        this.ownDocIDs.delete(id);
                        continue;
                    }
                    const update = UpdateDocSchema.safeParse(change.doc.data());
                    if (!update.success) {
                        console.error('Malformed remote Yjs update', id);
                        continue;
                    }
                    const data = update.data;
                    if (data.writer === this.writer) continue;
                    try {
                        this.crdt.applyRemoteUpdate(base64ToBytes(data.bytes));
                    } catch (err) {
                        console.error('Failed to apply remote Yjs update', err);
                    }
                }
            },
            (err) => {
                console.error('YjsFirestoreProvider snapshot error', err);
                // Surface the dropped live-sync stream (e.g. flip the offline
                // indicator on a connectivity error) instead of failing silently.
                this.onSyncError?.(err);
            },
        );
    }

    private detachLocal: () => void = () => undefined;

    /** Access the underlying Y.Doc via Yjs's exported helper — we
     *  intentionally keep this as a method so tests can stub it. */
    private getYDoc(): Y.Doc {
        // The CRDT owns its Y.Doc; we get at it through encodeStateVector +
        // a temporary Y.Doc isn't sufficient because we need the actual
        // doc instance for the update event. Surface it via the
        // already-public `applyRemoteUpdate` indirectly: we use the
        // event-driven approach instead.
        //
        // Since ProjectCRDT.applyLocalEdit transacts inside the same
        // Y.Doc, listening on Y.Doc 'update' is correct.
        //
        // We can't reach into ProjectCRDT's private field; instead, we
        // use a Yjs-level reflection: ProjectCRDT exposes
        // onChange() for materialized text and applyRemoteUpdate for
        // bytes. For now, treat ProjectCRDT as a black box by tapping
        // its internals through a tiny accessor — added below.
        return this.crdt.getInternalDoc();
    }

    private scheduleFlush(): void {
        // Refuse to schedule after stop() — otherwise an addDoc failure
        // during the final flush would re-queue and re-schedule, firing
        // after the provider was supposed to be torn down. Also refuse
        // once we've learned this session can't write; further attempts
        // would just rediscover the same permission-denied error.
        if (this.stopped || this.writeForbidden) return;
        if (this.flushTimer !== undefined) return;
        this.flushTimer = setTimeout(
            () => {
                this.flushTimer = undefined;
                void this.flush();
            },
            // After a failure, wait longer each time and not in step with
            // everyone else who failed at the same moment.
            this.failures === 0
                ? UPDATE_DEBOUNCE_MS
                : nextPublishRetryDelay(this.failures - 1),
        );
    }

    /**
     * Say whether anyone else is editing this project.
     *
     * When the first of them arrives and something was typed alone, the whole
     * document is published once. Leaving it to the next save was not enough:
     * updates published from then on depend on those edits, and a newcomer who
     * never received them (another tab on this device reliably did not) showed
     * none of what followed either.
     */
    setAudience(present: boolean): void {
        const arrived = present && !this.audience;
        this.audience = present;
        if (!arrived || !this.unsent) return;
        this.unsent = false;
        if (this.stopped || !this.mayWrite()) return;
        this.pendingUpdates = [Y.encodeStateAsUpdateV2(this.getYDoc())];
        if (this.flushTimer !== undefined) {
            clearTimeout(this.flushTimer);
            this.flushTimer = undefined;
        }
        void this.flush();
    }

    /**
     * Delete the update documents this session has seen, for the last editor
     * to leave a project. Only safe once the project itself has been saved
     * from a copy that holds them all, which is the caller's to know.
     */
    async deleteSeen(): Promise<void> {
        const ids = [...this.seen].slice(0, MAX_LOG_CLEANUP);
        this.seen.clear();
        for (let start = 0; start < ids.length; start += CLEANUP_BATCH) {
            const batch = writeBatch(this.db);
            for (const id of ids.slice(start, start + CLEANUP_BATCH))
                batch.delete(
                    doc(
                        this.db,
                        Domain.Projects,
                        this.projectID,
                        'updates',
                        id,
                    ),
                );
            await batch.commit();
        }
    }

    /** True when this session has seen update documents it could delete. */
    hasSeen(): boolean {
        return this.seen.size > 0;
    }

    /** Pause or resume publishing. Used by ProjectsDatabase to suspend
     *  this provider while the local user is waiting for an editing slot
     *  at the concurrent-editor cap — their local edits accumulate in
     *  pendingUpdates and flush as soon as a slot opens. */
    setPaused(paused: boolean): void {
        const wasPaused = this.paused;
        this.paused = paused;
        if (wasPaused && !paused && this.pendingUpdates.length > 0) {
            this.scheduleFlush();
        }
    }

    private async flush(): Promise<void> {
        if (this.pendingUpdates.length === 0) return;
        if (this.paused || this.writeForbidden) return;
        // Y.mergeUpdatesV2 is always available; the previous ternary
        // silently dropped tail updates when it was misconfigured.
        const merged = Y.mergeUpdatesV2(this.pendingUpdates);
        this.pendingUpdates = [];
        const payload: UpdateDoc = {
            bytes: bytesToBase64(merged),
            writer: this.writer,
            seq: this.seqCounter++,
            sentAt: Date.now(),
        };
        const updatesCollection = collection(
            this.db,
            Domain.Projects,
            this.projectID,
            'updates',
        );
        try {
            const ref = await addDoc(updatesCollection, payload);
            this.ownDocIDs.add(ref.id);
            this.seen.add(ref.id);
            this.failures = 0;
        } catch (err) {
            if (
                err instanceof FirebaseError &&
                err.code === 'permission-denied'
            ) {
                // If we were created with writable=true (the rule
                // checked out at activation) but Firestore still said
                // no, the likely culprit is a stale auth token from a
                // long-running session where the event loop got starved
                // and missed the 55-minute refresh. Force a refresh
                // and try once before giving up.
                if (
                    this.mayWrite() &&
                    !this.authRefreshAttempted &&
                    this.refreshAuth !== undefined
                ) {
                    this.authRefreshAttempted = true;
                    try {
                        await this.refreshAuth();
                        const retryRef = await addDoc(
                            updatesCollection,
                            payload,
                        );
                        this.ownDocIDs.add(retryRef.id);
                        this.seen.add(retryRef.id);
                        this.failures = 0;
                        return;
                    } catch (retryErr) {
                        if (!(
                            retryErr instanceof FirebaseError &&
                            retryErr.code === 'permission-denied'
                        )) {
                            // Refresh or retry failed transiently —
                            // re-queue and let the next flush try
                            // again. We've already burned our retry
                            // latch, so a second permission-denied
                            // would now take the terminal path.
                            console.error(
                                'YjsFirestoreProvider publish retry failed',
                                retryErr,
                            );
                            this.failures++;
                            this.pendingUpdates.unshift(merged);
                            this.scheduleFlush();
                            return;
                        }
                        // Genuine permission-denied even after refresh —
                        // fall through to the terminal path.
                    }
                }

                // permission-denied is terminal: the Firestore rule
                // will say no for every subsequent attempt this
                // session, so retrying just spams the console and
                // burns quota. Drop the pending bytes, mark the
                // provider write-forbidden, and stay subscribed for
                // incoming updates so the user still sees peers'
                // edits.
                this.writeForbidden = true;
                this.pendingUpdates = [];
                console.warn(
                    'YjsFirestoreProvider: write denied by Firestore rules; ' +
                        'further local edits will not publish for this session.',
                );
                // Tell the owner so the user learns their live edits have
                // stopped reaching peers (otherwise this is console-only).
                this.onWriteForbidden?.();
                return;
            }
            if (
                err instanceof FirebaseError &&
                err.code === 'invalid-argument'
            ) {
                // The document itself was refused (too large, most often), and
                // will be every time. Dropping it loses nothing: the edits are
                // in the project's next save, and later updates wait for them.
                console.warn(
                    'YjsFirestoreProvider: update refused as invalid; leaving it to the next save.',
                );
                return;
            }
            console.error('YjsFirestoreProvider publish failed', err);
            // Transient error — re-queue and retry, backing off.
            this.failures++;
            this.pendingUpdates.unshift(merged);
            this.scheduleFlush();
        }
    }

    /**
     * Stop publishing and unsubscribe from the subcollection.
     *
     * Before tearing down we flush any pending updates that the
     * debounce timer hadn't gotten to yet. Without this, a user
     * navigating away from a project within the publish window
     * after a keystroke would silently drop those updates on the
     * floor for connected peers — the local Y.Doc still has the
     * edits and {@link ProjectsDatabase.deactivateCRDT} persists the
     * snapshot, so they're not lost from the project itself, but
     * peers actively viewing this project would not see them through
     * the realtime subcollection listener until the next time someone
     * triggered a snapshot read. Flushing closes that gap.
     *
     * When `paused` is true (the local user was waiting for a
     * concurrent-editor slot and never got one), we deliberately do
     * NOT publish — the at-cap design says their edits shouldn't
     * escape the local replica. Those edits still survive locally
     * because they're in the Y.Doc and deactivateCRDT writes the
     * snapshot to the project doc, where peers will see them via
     * the next project-doc onSnapshot.
     */
    async stop(): Promise<void> {
        if (this.stopped) return;
        this.stopped = true;
        this.detachLocal();
        if (this.flushTimer !== undefined) {
            clearTimeout(this.flushTimer);
            this.flushTimer = undefined;
        }
        if (this.pendingUpdates.length > 0 && !this.paused) {
            try {
                await this.flush();
            } catch (err) {
                console.error(
                    'YjsFirestoreProvider stop: final flush failed',
                    err,
                );
            }
        }
        if (this.unsubscribe !== undefined) {
            this.unsubscribe();
            this.unsubscribe = undefined;
        }
    }
}
