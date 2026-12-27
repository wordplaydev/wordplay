import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type {
    RequestTeacherInputs,
    RequestTeacherOutput,
    TeacherRequest,
} from 'shared-types';
import { hasClaim } from './claims.js';
import { withinDailyLimit } from './dailyLimit.js';
import { FeedbackTo } from './email/addresses.js';
import { renderEmail } from './email/layout.js';
import { teachersWaiting } from './email/messages/teacher.js';
import { sendEmails } from './email/send.js';
import { HandleCollection, isHandle } from './handles.js';
import { TeacherRequestsCollection, requestRefusal } from './teacherRequest.js';

/**
 * Ask to teach.
 *
 * A callable and not a document the client writes, because who may ask is
 * decided by their Auth address and their handle, which no rule can read.
 */
export default async function requestTeacher(
    request: CallableRequest<RequestTeacherInputs>,
): Promise<RequestTeacherOutput> {
    const uid = request.auth?.uid;
    if (uid === undefined) return { error: 'failed' };
    // Nothing to ask for: a superuser may teach too.
    if (hasClaim(request.auth?.token, 'teacher')) return { status: 'approved' };

    const db = getFirestore();
    const now = Date.now();
    const about = request.data?.about;
    const [user, handle] = await Promise.all([
        getAuth()
            .getUser(uid)
            .catch(() => undefined),
        db
            .collection(HandleCollection)
            .doc(uid)
            .get()
            .then(
                (doc) => doc.data(),
                () => undefined,
            ),
    ]);
    if (user === undefined) return { error: 'failed' };
    const refusal = requestRefusal(
        {
            email: user.email,
            emailVerified: user.emailVerified,
            emailEligibleOn: isHandle(handle)
                ? handle.emailEligibleOn
                : undefined,
        },
        about,
        now,
    );
    if (refusal !== undefined) return { error: refusal };
    if (typeof about !== 'string') return { error: 'invalid' };

    if (!(await withinDailyLimit(uid, 'teacherRequests')))
        return { error: 'daily' };

    try {
        const requests = db.collection(TeacherRequestsCollection);
        // Asked before this one is written, so it is never the one found.
        const waiting = await requests
            .where('status', '==', 'pending')
            .limit(1)
            .get();
        const record: TeacherRequest = {
            uid,
            about: about.trim(),
            status: 'pending',
            requested: now,
        };
        await requests.doc(uid).set(record);

        // Only the first of a wave is mailed at once; the daily reminder covers
        // the rest, or a launch week would be hundreds of these.
        if (waiting.empty) {
            const { subject, html, text } = renderEmail(teachersWaiting(1));
            await sendEmails([
                { to: FeedbackTo, subject, html, text, unsubscribe: undefined },
            ]);
        }
    } catch (error) {
        console.error('Could not record a request to teach', error);
        return { error: 'failed' };
    }
    return { status: 'pending' };
}
