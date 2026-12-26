import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { isRecord } from './shared/guards.js';

/**
 * A record of one attempt to create a class, so a retry is answered rather than
 * re-run (#1347).
 *
 * `createClass` mints up to fifty accounts and then writes a class document. If
 * the response is dropped on the way back — a closed laptop, a flaky network —
 * the teacher sees a failure, and every retry fails again on the usernames
 * their own first attempt took. There is no way out of that from the form, and
 * no way to tell whether the class was made.
 *
 * The fix is a document named after the attempt. Firestore's `create` either
 * wins or fails, so it is the only primitive here that can decide a race, and
 * the class document and this record are written in one batch so "the class
 * exists" and "the record says so" cannot disagree.
 */

export const ClassCreationCollection = 'classCreations';

/** How long an attempt may be in flight before a retry stops waiting for it.
 *  Generously longer than minting fifty accounts, which takes seconds. */
export const InFlightGraceMs = 5 * 60 * 1000;

/** How long the function may run. Under the grace, so an attempt a retry
 *  takes over has stopped and cannot make an account after it is cleaned up. */
export const CreateClassTimeoutSeconds = 240;

/** How long a finished record is kept before the reservation sweep tidies it.
 *  Long enough that a retry days later still answers, short enough that the
 *  collection is not a permanent log of every class ever made. */
export const RecordKeptMs = 7 * 24 * 60 * 60 * 1000;

export type ClassCreationStudent = { username: string; existed: boolean };

export type ClassCreation = {
    v: 1;
    teacher: string;
    started: number;
    /** Written with the class document, in the same batch. Present means the
     *  attempt finished, and this is the answer every later retry gets. */
    classid?: string;
    students?: ClassCreationStudent[];
    /** The accounts this attempt set out to make, written before the first is
     *  made. If the attempt dies, these are what a retry has to take back. */
    accounts?: PlannedAccount[];
};

export type PlannedAccount = { uid: string; username: string };

function isPlannedAccount(value: unknown): value is PlannedAccount {
    return (
        isRecord(value) &&
        typeof value.uid === 'string' &&
        typeof value.username === 'string'
    );
}

/** Whether a stored document is a class-creation attempt. */
export function isClassCreation(value: unknown): value is ClassCreation {
    return (
        isRecord(value) &&
        value.v === 1 &&
        typeof value.teacher === 'string' &&
        typeof value.started === 'number' &&
        (value.classid === undefined || typeof value.classid === 'string') &&
        (value.students === undefined ||
            (Array.isArray(value.students) &&
                value.students.every(
                    (student) =>
                        isRecord(student) &&
                        typeof student.username === 'string' &&
                        typeof student.existed === 'boolean',
                ))) &&
        (value.accounts === undefined ||
            (Array.isArray(value.accounts) &&
                value.accounts.every(isPlannedAccount)))
    );
}

/**
 * The accounts a dead attempt left behind, for its own teacher's retry to take
 * back before it checks which names are free. None while the attempt may still
 * be running, and none once it finished.
 */
export function abandonedAccounts(
    stored: ClassCreation | undefined,
    teacher: string,
    now: number,
): PlannedAccount[] {
    if (
        stored === undefined ||
        stored.teacher !== teacher ||
        stored.classid !== undefined ||
        now - stored.started < InFlightGraceMs
    )
        return [];
    return stored.accounts ?? [];
}

export type ClaimResult =
    /** This call owns the attempt and should go ahead. */
    | { kind: 'claimed' }
    /** An earlier call already finished it; answer with this. */
    | { kind: 'done'; classid: string; students: ClassCreationStudent[] }
    /** An earlier call is still running, or died without cleaning up. */
    | { kind: 'inflight' };

export function creationRef(db: Firestore, key: string) {
    return db.collection(ClassCreationCollection).doc(key);
}

/**
 * Take ownership of an attempt, or report what became of it.
 *
 * Called after every validation and before the first reservation, so a roster
 * the teacher still has to fix leaves no record and an edited retry is a fresh
 * attempt rather than an in-flight one.
 *
 * A claim by a different teacher answers `inflight` rather than `done`: a
 * guessed key must not read back somebody else's class id.
 */
/**
 * What to do about an attempt, given whatever is already recorded for it.
 *
 * Pure, the way `reservationAction` is: the decision is the whole of this, and
 * asserting it through a Firestore double would be asserting the double. It
 * also keeps `vi.mock` out of functions/src, where nothing catches a mock
 * leaking into the next test file sharing the worker.
 */
export function claimAction(
    stored: ClassCreation | undefined,
    teacher: string,
    now: number,
): ClaimResult {
    if (stored === undefined) return { kind: 'claimed' };
    // A guessed key must not read back somebody else's class id.
    if (stored.teacher !== teacher) return { kind: 'inflight' };
    if (stored.classid !== undefined)
        return {
            kind: 'done',
            classid: stored.classid,
            students: stored.students ?? [],
        };
    // Still running: say so, rather than minting a second set of accounts for a
    // class that is about to exist.
    if (now - stored.started < InFlightGraceMs) return { kind: 'inflight' };
    // Past the grace with no class id, the earlier run died. Hand the attempt
    // to this one: if it died before creating anything the retry simply works,
    // and if it died after, the usernames it took are reported by name — a
    // better answer than waiting for a run that will never finish.
    return { kind: 'claimed' };
}

export async function claimCreation(
    key: string,
    teacher: string,
    now: number = Date.now(),
): Promise<ClaimResult> {
    const db = getFirestore();
    const ref = creationRef(db, key);
    return db.runTransaction<ClaimResult>(async (transaction) => {
        // An attempt that can't be read is treated as none: a record this
        // code didn't write is not one it can resume.
        const raw = (await transaction.get(ref)).data();
        const stored = isClassCreation(raw) ? raw : undefined;
        const action = claimAction(stored, teacher, now);
        // `set` rather than `create`, since a claim also takes over the record
        // of an attempt that died.
        if (action.kind === 'claimed')
            transaction.set(ref, {
                v: 1,
                teacher,
                started: now,
            } satisfies ClassCreation);
        return action;
    });
}
