import { getAuth } from 'firebase-admin/auth';
import { FieldPath, getFirestore } from 'firebase-admin/firestore';
import {
    ClassCreationCollection,
    RecordKeptMs,
    type ClassCreation,
    isClassCreation,
} from './classCreation.js';
import {
    HandleCollection,
    UsernameCollection,
    type Reservation,
    isReservation,
} from './handles.js';
import { PublicNamesCollection } from './publicName.js';

/**
 * Tidy username reservations whose accounts are gone, and holds that were never
 * completed (#628).
 *
 * Two things leave a reservation behind, and neither is a bug that can be
 * designed away:
 *
 * - `Database.deleteAccount` deletes the creator document, then the auth user,
 *   and its own docstring already admits the window between them. If the
 *   process ends in that window the name is held by a uid that no longer
 *   resolves, and nobody can ever claim it again.
 * - `joinAccount` holds a name across `createUser`, which cannot be inside the
 *   Firestore transaction. It releases the hold when creation fails, but a
 *   function killed mid-flight releases nothing.
 *
 * The two get opposite treatment, which is the whole point of the pass:
 *
 * - A **pending** hold (no uid, no tombstone) older than the grace period is
 *   *deleted*. Nothing was ever named this, so no `@username/Character`
 *   reference can point at it, and holding it forever would punish a creator
 *   for our own crash.
 * - A hold whose **uid no longer resolves** is *retired*, not freed. Deleting an
 *   account deletes its projects but not its characters, and a re-issued name
 *   would silently re-point live references in anyone's project at a stranger's
 *   work. Losing a name forever is the cheaper failure.
 */

/** How long a hold may sit before it is assumed abandoned. Generously longer
 *  than any account creation, so a slow one is never swept out from under. */
const PendingGraceMs = 60 * 60 * 1000;

/** Cap each run so the whole collection is never loaded into one invocation.
 *  A run starts after the last name the one before read, so every name is
 *  looked at in turn; reading the same first few left the rest unswept. */
const SweepPerRun = 1000;

/** How many accounts Auth answers for in one request. */
const AccountsPerAsk = 100;

/** Where the last run stopped, by the name it read last. */
const Place = 'meta/sweeps';

/** The slices of `items` that are each asked about in one request. */
export function batchesOf<T>(items: readonly T[], size: number): T[][] {
    const batches: T[][] = [];
    for (let start = 0; start < items.length; start += size)
        batches.push(items.slice(start, start + size));
    return batches;
}

export type SweepReport = {
    released: number;
    retired: number;
    kept: number;
    /** Finished class-creation attempts tidied away (#1347). */
    attempts: number;
};

/**
 * Whether a class-creation record has outlived its purpose.
 *
 * It exists so a retry after a dropped response is answered rather than re-run,
 * which is a question nobody asks a week later — and keeping every one forever
 * would turn the collection into a permanent log of every class ever made.
 * An unfinished one is swept on the same schedule: `claimCreation` already
 * hands a stale attempt to the next caller, so this is only tidying.
 */
export function attemptIsSpent(attempt: ClassCreation, now: number): boolean {
    return now - attempt.started > RecordKeptMs;
}

/**
 * What to do with one reservation, before anything is looked up.
 *
 * `check` means "this claims a uid, so go and see whether that account still
 * exists" — the only branch that needs a round trip, and the only one that can
 * end in a tombstone.
 */
export function reservationAction(
    held: Reservation,
    now: number,
): 'keep' | 'release' | 'check' {
    // Already a tombstone: nothing to decide, and never re-issued.
    if (held.retiredAt !== undefined) return 'keep';
    if (held.uid !== null) return 'check';
    // A hold with no uid is an account creation in flight. Give it long enough
    // that a slow one is never swept out from under, then assume it died.
    return now - held.claimed < PendingGraceMs ? 'keep' : 'release';
}

export default async function sweepReservations(): Promise<SweepReport> {
    const db = getFirestore();
    const place = (await db.doc(Place).get()).get('reservations');
    const names = db
        .collection(UsernameCollection)
        .orderBy(FieldPath.documentId());
    const reservations = await (
        typeof place === 'string' ? names.startAfter(place) : names
    )
        .limit(SweepPerRun)
        .get();
    // A short page is the end, so the next run starts over from the top.
    await db.doc(Place).set(
        {
            reservations:
                reservations.size < SweepPerRun
                    ? null
                    : (reservations.docs[reservations.size - 1]?.id ?? null),
        },
        { merge: true },
    );

    const report: SweepReport = {
        released: 0,
        retired: 0,
        kept: 0,
        attempts: 0,
    };
    const now = Date.now();

    // Imported here so the policy above can be tested without it: the root
    // `npm ci` does not install functions/node_modules, and a top-level import
    // fails every unit run in CI.
    const { PromisePool } = await import('@supercharge/promise-pool');

    /** Reservations that name an account, which has to be asked about. */
    const claimed: { ref: FirebaseFirestore.DocumentReference; uid: string }[] =
        [];
    await PromisePool.for(reservations.docs)
        .withConcurrency(3)
        .process(async (doc) => {
            // A reservation this sweep can't read is kept: deleting is
            // irreversible, and a shape it doesn't know is not a stale one.
            const held = doc.data();
            const action = isReservation(held)
                ? reservationAction(held, now)
                : 'keep';
            if (action === 'release') {
                await doc.ref.delete();
                report.released++;
            } else if (action === 'check' && typeof held.uid === 'string')
                claimed.push({ ref: doc.ref, uid: held.uid });
            else report.kept++;
        });

    // Asked a hundred at a time: one request per name was most of the run.
    await PromisePool.for(batchesOf(claimed, AccountsPerAsk))
        .withConcurrency(2)
        .process(async (batch) => {
            // Only Auth saying "there is no such account" retires a name. A
            // request that fails (a quota, a timeout) answers nothing, and
            // counting it as the account being gone took live creators'
            // usernames away.
            const gone = await getAuth()
                .getUsers(batch.map(({ uid }) => ({ uid })))
                .then(
                    (answer) =>
                        new Set(
                            answer.notFound.map((missing) =>
                                'uid' in missing ? missing.uid : undefined,
                            ),
                        ),
                )
                .catch(() => new Set<string | undefined>());
            for (const { ref, uid } of batch) {
                if (!gone.has(uid)) {
                    report.kept++;
                    continue;
                }
                await ref.update({ uid: null, retiredAt: now });
                // The handle is what the rest of the app reads, so it goes; the
                // tombstone is what keeps the name from being re-issued.
                await db
                    .collection(HandleCollection)
                    .doc(uid)
                    .delete()
                    .catch(() => undefined);
                await db
                    .collection(PublicNamesCollection)
                    .doc(uid)
                    .delete()
                    .catch(() => undefined);
                report.retired++;
            }
        });

    // Class-creation records, in the same pass and under the same per-run cap.
    // Only the ones old enough to go are asked for: taking the first so many
    // of all of them would wait behind this week's.
    const attempts = await db
        .collection(ClassCreationCollection)
        .where('started', '<', now - RecordKeptMs)
        .limit(SweepPerRun)
        .get();
    await PromisePool.for(attempts.docs)
        .withConcurrency(3)
        .process(async (doc) => {
            const attempt = doc.data();
            if (!isClassCreation(attempt) || !attemptIsSpent(attempt, now))
                return;
            await doc.ref.delete().catch(() => undefined);
            report.attempts++;
        });

    console.log('Username reservation sweep:', JSON.stringify(report));
    return report;
}
