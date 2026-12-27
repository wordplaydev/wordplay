import type {
    AddClassStudentError,
    ResetStudentPasswordError,
} from 'shared-types';
import { isRecord, isStringArray } from './shared/guards.js';

/** The most students a class may hold, the same cap `createClass` puts on a
 *  roster. */
export const MaxClassSize = 50;

/**
 * Why a caller may not add a student to this class, or undefined if they may.
 * A leaf module so it can be tested without firebase-admin.
 *
 * Only a password class: an email class's teacher affirmed they may bind
 * students' addresses at creation, and a student with an address can make their
 * own account, which the class page already adds.
 */
export function classStudentRefusal(
    classy: unknown,
    caller: string | undefined,
    isTeacher: boolean,
): AddClassStudentError | undefined {
    if (caller === undefined || !isTeacher) return 'not-teacher';
    if (!isRecord(classy)) return 'failed';
    const { teachers, learners, affirmation } = classy;
    if (!isStringArray(teachers) || !teachers.includes(caller))
        return 'not-teacher';
    if (affirmation !== undefined) return 'not-password-class';
    if (!isStringArray(learners)) return 'failed';
    if (learners.length >= MaxClassSize) return 'limit';
    return undefined;
}

/**
 * Why a teacher may not change this student's password, or undefined if they
 * may.
 *
 * The test that matters is `madeBy`: the account's own record of the teacher
 * who created it. Membership cannot stand in for it, because a teacher can add
 * any existing account to a class, and "reset a learner's password" would then
 * be a way to take over anyone's account.
 */
export function passwordResetRefusal(
    classy: unknown,
    caller: string | undefined,
    isTeacher: boolean,
    student: unknown,
    /** The student's handle's `madeBy`, and whether they sign in by username. */
    account: { madeBy: string | undefined; usernameOnly: boolean },
): ResetStudentPasswordError | undefined {
    if (caller === undefined || !isTeacher) return 'not-teacher';
    if (!isRecord(classy)) return 'failed';
    const { teachers, learners } = classy;
    if (!isStringArray(teachers) || !teachers.includes(caller))
        return 'not-teacher';
    if (
        typeof student !== 'string' ||
        !isStringArray(learners) ||
        !learners.includes(student)
    )
        return 'not-yours';
    // An account with a mailbox resets itself by a sign-in link.
    if (account.madeBy !== caller || !account.usernameOnly) return 'not-yours';
    return undefined;
}
