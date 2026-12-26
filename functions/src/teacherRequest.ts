import { isRecord } from './shared/guards.js';
import type { TeacherRequest, TeacherRequestStatus } from './shared/index.js';
import { UsernameEmailDomain } from './username.js';

/**
 * The rules of asking to teach, with nothing around them.
 *
 * Apart from the callables so they can be tested without an emulator, and so a
 * root test can import them: this file reaches no Firebase package.
 */

export const TeacherRequestsCollection = 'teacherRequests';

/** Room for a school, a subject and an age group, and not for an essay.
 *  Mirrored in src/db/teachers/teacherRequest.ts; teacherRequestSync.test.ts
 *  compares them. */
export const MaxTeacherRequestLength = 1000;

/** How many waiting requests one page of the queue holds, and how many one
 *  decision may cover. */
export const TeacherRequestPage = 100;

/** What is known about whoever is asking. */
export type Asker = {
    email: string | undefined;
    emailVerified: boolean;
    /** `handles/{uid}.emailEligibleOn`, when the account has one. */
    emailEligibleOn: number | undefined;
};

/**
 * Why someone may not ask, or undefined if they may.
 *
 * A teacher makes accounts for children, so they must be someone we can write
 * to: a username-only account has no mailbox, and one not yet old enough to
 * hold an address is a student's.
 */
export function requestRefusal(
    who: Asker,
    about: unknown,
    now: number,
): 'ineligible' | 'invalid' | undefined {
    const email = who.email ?? '';
    if (
        email === '' ||
        email.endsWith(UsernameEmailDomain) ||
        !who.emailVerified ||
        (who.emailEligibleOn !== undefined && who.emailEligibleOn > now)
    )
        return 'ineligible';
    if (
        typeof about !== 'string' ||
        about.trim() === '' ||
        about.length > MaxTeacherRequestLength
    )
        return 'invalid';
    return undefined;
}

function isStatus(value: unknown): value is TeacherRequestStatus {
    return value === 'pending' || value === 'approved' || value === 'denied';
}

/** Whether a stored document is a request. */
export function isTeacherRequest(data: unknown): data is TeacherRequest {
    return (
        isRecord(data) &&
        typeof data.uid === 'string' &&
        typeof data.about === 'string' &&
        isStatus(data.status) &&
        typeof data.requested === 'number'
    );
}

/** The uids a decision names, or undefined if it names too many or none. */
export function decidable(uids: unknown): string[] | undefined {
    if (!Array.isArray(uids)) return undefined;
    const named = uids.filter(
        (uid): uid is string =>
            typeof uid === 'string' && uid !== '' && !uid.includes('/'),
    );
    if (named.length !== uids.length) return undefined;
    const unique = [...new Set(named)];
    return unique.length === 0 || unique.length > TeacherRequestPage
        ? undefined
        : unique;
}
