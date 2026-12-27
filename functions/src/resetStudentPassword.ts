import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type {
    ResetStudentPasswordInputs,
    ResetStudentPasswordOutput,
} from 'shared-types';
import { hasClaim } from './claims.js';
import { MinimumPasswordLength } from './classRoster.js';
import { passwordResetRefusal } from './classStudentRefusal.js';
import { withinDailyLimit } from './dailyLimit.js';
import { HandleCollection, isHandle } from './handles.js';
import { usernameFromEmail } from './username.js';

/**
 * Give a student a new password, for the teacher who made their account.
 *
 * A student with a username and no mailbox cannot reset their own password,
 * and the only way used to be a superuser running a script with the production
 * key. Who may is decided by `passwordResetRefusal`.
 *
 * NOTHING IN `request.data` MAY BE LOGGED: it carries a password.
 */
export default async function resetStudentPassword(
    request: CallableRequest<ResetStudentPasswordInputs>,
): Promise<ResetStudentPasswordOutput> {
    const db = getFirestore();
    const auth = getAuth();
    const { classid, uid, password } = request.data;
    if (
        typeof classid !== 'string' ||
        classid === '' ||
        classid.includes('/') ||
        typeof uid !== 'string' ||
        uid === '' ||
        uid.includes('/')
    )
        return { error: 'failed' };
    if (typeof password !== 'string' || password.length < MinimumPasswordLength)
        return { error: 'invalid' };

    const teacher = request.auth?.uid;
    const [classy, handle, user] = await Promise.all([
        db
            .collection('classes')
            .doc(classid)
            .get()
            .then(
                (doc) => doc.data(),
                () => undefined,
            ),
        db
            .collection(HandleCollection)
            .doc(uid)
            .get()
            .then(
                (doc) => doc.data(),
                () => undefined,
            ),
        auth.getUser(uid).catch(() => undefined),
    ]);
    const refusal = passwordResetRefusal(
        classy,
        teacher,
        hasClaim(request.auth?.token, 'teacher'),
        uid,
        {
            madeBy: isHandle(handle) ? handle.madeBy : undefined,
            usernameOnly:
                user !== undefined &&
                usernameFromEmail(user.email ?? '') !== undefined,
        },
    );
    if (refusal !== undefined) return { error: refusal };
    if (teacher === undefined) return { error: 'failed' };

    if (!(await withinDailyLimit(teacher, 'passwords')))
        return { error: 'daily' };

    try {
        // Changing a password also signs the account out everywhere else.
        await auth.updateUser(uid, { password });
    } catch {
        // Never log the error's request: it carries the password.
        console.error('Could not change a student password');
        return { error: 'failed' };
    }
    return {};
}
