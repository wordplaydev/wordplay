import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import type { GetTeacherRequestsOutput, TeacherRequest } from 'shared-types';
import { hasClaim } from './claims.js';
import { getHandles } from './handles.js';
import {
    TeacherRequestPage,
    TeacherRequestsCollection,
    isTeacherRequest,
} from './teacherRequest.js';
import { usernameFromEmail } from './username.js';

/**
 * The requests to teach that are waiting, oldest first, for a superuser.
 *
 * A callable and not a query, because deciding needs the asker's address and
 * addresses live only in Auth.
 */
export default async function getTeacherRequests(
    request: CallableRequest<void>,
): Promise<GetTeacherRequestsOutput> {
    if (!hasClaim(request.auth?.token, 'admin'))
        throw new HttpsError(
            'permission-denied',
            'Only an administrator may see requests to teach.',
        );

    const found = await getFirestore()
        .collection(TeacherRequestsCollection)
        .where('status', '==', 'pending')
        .orderBy('requested')
        .limit(TeacherRequestPage + 1)
        .get();
    const waiting: TeacherRequest[] = [];
    for (const doc of found.docs) {
        const data: unknown = doc.data();
        if (isTeacherRequest(data)) waiting.push(data);
    }
    const page = waiting.slice(0, TeacherRequestPage);
    if (page.length === 0) return { requests: [], more: false };

    // One Auth call and one handle read for the page, which is Auth's ceiling
    // for a single lookup.
    const [users, handles] = await Promise.all([
        getAuth().getUsers(page.map(({ uid }) => ({ uid }))),
        getHandles(page.map(({ uid }) => uid)),
    ]);
    const emails = new Map(
        users.users.map((user) => [user.uid, user.email ?? null]),
    );
    return {
        requests: page.map(({ uid, about, requested }) => {
            const email = emails.get(uid) ?? null;
            return {
                uid,
                username:
                    handles.get(uid)?.username ??
                    usernameFromEmail(email ?? '') ??
                    null,
                email,
                about,
                requested,
            };
        }),
        more: found.size > TeacherRequestPage,
    };
}
