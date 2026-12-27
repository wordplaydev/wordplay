import { withinDailyLimit } from './dailyLimit.js';
import { getAuth, type UserRecord } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type { CreateClassInputs, CreateClassOutput } from 'shared-types';
import {
    abandonedAccounts,
    claimAction,
    claimCreation,
    creationRef,
    InFlightGraceMs,
    isClassCreation,
} from './classCreation.js';
import {
    isCreationKey,
    readRoster,
    type RosterStudent,
} from './classRoster.js';
import { hasClaim } from './claims.js';
import { getHandles, releaseAbandoned } from './handles.js';
import { mintAccounts, undoAccounts } from './mintAccounts.js';
import { pooled } from './pooled.js';
import { usernameFromEmail } from './username.js';

/**
 * Create a class, and the student accounts it needs (#1347).
 *
 * NOTHING IN `request.data` MAY BE LOGGED: a roster is up to fifty passwords,
 * and the joinAccount rule applies here for fifty times the reason.
 */

/** What one student ended up with, alongside what the class document needs. */
type Placed = {
    uid: string;
    username: string;
    existed: boolean;
    meta: string[];
};

function fail(
    kind: NonNullable<CreateClassOutput['error']>['kind'],
    info: string,
): CreateClassOutput {
    return { classid: undefined, error: { kind, info } };
}

export default async function createClass(
    request: CallableRequest<CreateClassInputs>,
): Promise<CreateClassOutput> {
    const auth = getAuth();
    const db = getFirestore();
    const {
        teacher,
        name,
        description,
        students,
        existing,
        method,
        affirmed,
        key,
    } = request.data;

    // Make sure there aren't too many students.
    if (Array.isArray(students) && students.length > 50)
        return fail('limit', '');

    // This endpoint creates up to 50 accounts per call and, until #1299,
    // checked nothing about who was calling it: any signed-in caller could pass
    // any existing teacher's uid. That is account minting with a bulk discount.
    // The claim half admits a superuser too (`admin` implies `teacher`); the
    // "and only their own" half deliberately does not, since that is what keeps
    // this from minting fifty accounts on someone else's behalf.
    if (
        request.auth?.uid !== teacher ||
        !hasClaim(request.auth.token, 'teacher')
    )
        return fail(
            'generic',
            'Only a teacher may create a class, and only their own',
        );

    // Ensure the teacher is a valid user ID.
    try {
        await auth.getUser(teacher);
    } catch (error) {
        console.error(JSON.stringify(error));
        return fail('generic', "The teacher user id provided doesn't exist");
    }

    if (!Array.isArray(existing))
        return fail('generic', 'expected a list of existing student ids');

    // Read the roster before anything is created, so a name that cannot be
    // claimed costs nothing rather than a partial round of reservations.
    const reading = readRoster(students, method, affirmed);
    if ('problem' in reading)
        return fail(reading.problem.kind, reading.problem.info);
    const roster = reading.students;
    // One answer for the whole class, which is what the four branches below
    // read instead of asking each student.
    const signin = reading.method;

    // A retry needs to name the same attempt, and a document id taken from
    // client input has to be constrained or a `/` in it walks out of the
    // collection.
    if (!isCreationKey(key))
        return fail('generic', 'expected an attempt key for this class');

    // Ensure each existing user is a valid user ID, and learn what they are
    // called. Their *handle*, never their address: the class document is read
    // by every member, and this field used to hold `user.email` verbatim.
    const existingUsers = new Map<string, UserRecord>();
    const lookups = await pooled(existing, 8, async (uid) =>
        existingUsers.set(uid, await auth.getUser(uid)),
    );
    if (lookups.failed)
        return fail(
            'generic',
            "One of the existing user ids provided doesn't exist",
        );

    // An earlier run of this attempt that died partway left accounts and held
    // names behind, and every retry then failed on its own usernames. Take
    // them back before asking which names are free.
    const stored = (
        await creationRef(db, key)
            .get()
            .catch(() => undefined)
    )?.data();
    const attempt = isClassCreation(stored) ? stored : undefined;

    // Answer a repeat of an attempt before asking which names are free: in a
    // password class the names its own first run took read as taken, so the
    // retry this record exists for was refused.
    const earlier = claimAction(attempt, teacher, Date.now());
    if (earlier.kind === 'done')
        return {
            classid: earlier.classid,
            error: undefined,
            students: earlier.students,
        };
    if (earlier.kind === 'inflight')
        return fail(
            'inflight',
            'This class may already have been created; check your classes',
        );

    const abandoned = abandonedAccounts(attempt, teacher, Date.now());
    if (attempt !== undefined && abandoned.length > 0) {
        await auth
            .deleteUsers(abandoned.map((account) => account.uid))
            .catch((error) =>
                console.error('Could not undo abandoned accounts', error),
            );
        // A name the dead run held is no newer than the run itself.
        const before = attempt.started + InFlightGraceMs;
        await pooled(abandoned, 8, (account) =>
            releaseAbandoned(account.uid, account.username, before),
        );
    }

    // Which addresses already have accounts. An address the teacher supplied is
    // adopted — a student who already uses Wordplay joins the class rather than
    // failing it — while a synthesized one means the *username* belongs to
    // someone, which is a roster to fix rather than an account to reuse.
    let found;
    try {
        found = await auth.getUsers(roster.map((s) => ({ email: s.address })));
    } catch (err) {
        return fail(
            'generic',
            `Unable to check for existing users: ${JSON.stringify(err)}`,
        );
    }
    const byAddress = new Map(
        found.users.map((user) => [(user.email ?? '').toLowerCase(), user]),
    );

    const adopt: { student: RosterStudent; user: UserRecord }[] = [];
    const mint: RosterStudent[] = [];
    const taken: string[] = [];
    for (const student of roster) {
        const user = byAddress.get(student.address.toLowerCase());
        if (user === undefined) mint.push(student);
        else if (signin === 'email') adopt.push({ student, user });
        else taken.push(student.username);
    }
    if (taken.length > 0)
        return fail(
            'account',
            `These usernames are already taken: ${taken.join(', ')}`,
        );

    // Everything that could be refused has been. Take the attempt, so a retry
    // after a dropped response is answered rather than run again.
    const claim = await claimCreation(key, teacher).catch(() => undefined);
    if (claim === undefined)
        return fail('generic', 'Could not record this attempt');
    if (claim.kind === 'done')
        return {
            classid: claim.classid,
            error: undefined,
            students: claim.students,
        };
    if (claim.kind === 'inflight')
        return fail(
            'inflight',
            'This class may already have been created; check your classes',
        );

    /** Forget this attempt, so the teacher's retry runs it afresh. */
    const forgetAttempt = () =>
        creationRef(db, key)
            .delete()
            .catch((error) =>
                console.error('Could not undo a class attempt', error),
            );

    // A class mints up to fifty accounts, so a teacher gets a day's worth of
    // them. Counted only for an attempt that is about to run, never a retry.
    if (!(await withinDailyLimit(teacher, 'classes'))) {
        await forgetAttempt();
        // A tab on an earlier release shows only this sentence for a kind it
        // does not know.
        return fail(
            'daily',
            'You have made as many classes as one day allows. Try again tomorrow.',
        );
    }

    // Choose each new account's uid and record them all before making any,
    // so a run that is cut off leaves a list of what to take back.
    const planned = mint.map((student) => ({
        ...student,
        uid: db.collection('handles').doc().id,
    }));
    const recorded = await creationRef(db, key)
        .update({
            accounts: planned.map(({ uid, username }) => ({ uid, username })),
        })
        .then(
            () => true,
            () => false,
        );
    if (!recorded) {
        await forgetAttempt();
        return fail('generic', 'Could not record this attempt');
    }

    // Okay, we're ready to create the user accounts!
    const minted = await mintAccounts(planned, signin, teacher);
    if ('failure' in minted) {
        await forgetAttempt();
        return minted.failure === 'taken'
            ? fail(
                  'account',
                  `The username ${minted.username} is not available`,
              )
            : fail('generic', 'Unable to create one of the accounts');
    }
    const rollback = async () => {
        await undoAccounts(minted.made);
        await forgetAttempt();
    };
    const placed = new Map<RosterStudent, Placed>();
    mint.forEach((student, index) => {
        const made = minted.made[index];
        if (made !== undefined)
            placed.set(student, {
                uid: made.uid,
                username: made.username,
                existed: false,
                meta: student.meta,
            });
    });

    // An adopted account keeps the name it already has, so the roster and the
    // teacher's download name the account that exists rather than the one the
    // form proposed.
    const adoptedHandles = await getHandles(adopt.map((a) => a.user.uid)).catch(
        () => new Map(),
    );
    for (const { student, user } of adopt)
        placed.set(student, {
            uid: user.uid,
            username:
                adoptedHandles.get(user.uid)?.username ??
                usernameFromEmail(user.email ?? '') ??
                student.username,
            existed: true,
            meta: student.meta,
        });

    const results = roster
        .map((student) => placed.get(student))
        .filter((result) => result !== undefined);

    // Every existing student gets a row too, padded to the same width as the
    // roster's so the table has no ragged rows.
    const existingHandles = await getHandles(existing).catch(() => new Map());
    const width = roster[0]?.meta.length ?? 0;

    const classRef = db.collection('classes').doc();
    try {
        const batch = db.batch();
        batch.set(classRef, {
            id: classRef.id,
            name,
            description,
            teachers: [teacher],
            learners: [...existing, ...results.map((r) => r.uid)],
            info: [
                ...results.map((r) => ({
                    uid: r.uid,
                    username: r.username,
                    meta: r.meta,
                })),
                ...existing.map((uid) => ({
                    uid,
                    // Never the address: this document is read by every member
                    // of the class. `''` is the floor when we know nothing.
                    username:
                        existingHandles.get(uid)?.username ??
                        usernameFromEmail(
                            existingUsers.get(uid)?.email ?? '',
                        ) ??
                        '',
                    meta: new Array(width).fill(''),
                })),
            ],
            galleries: [],
            ...(signin === 'email'
                ? { affirmation: { teacher, on: Date.now() } }
                : {}),
        });
        // One batch, so the class and the record that answers a retry cannot
        // disagree about whether it exists.
        batch.update(creationRef(db, key), {
            classid: classRef.id,
            students: results.map((r) => ({
                username: r.username,
                existed: r.existed,
            })),
        });
        await batch.commit();
    } catch (error) {
        console.error('Could not write a new class', error);
        await rollback();
        return fail('generic', 'Unable to create the class');
    }

    return {
        classid: classRef.id,
        error: undefined,
        students: results.map((r) => ({
            username: r.username,
            existed: r.existed,
        })),
    };
}
