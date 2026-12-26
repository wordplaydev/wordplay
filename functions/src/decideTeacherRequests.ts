import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import type {
    DecideTeacherRequestsInputs,
    DecideTeacherRequestsOutput,
} from 'shared-types';
import { nextClaims } from './claimChanges.js';
import { writeClaims } from './claimIndex.js';
import { hasClaim } from './claims.js';
import { teacherApproved } from './email/messages/teacher.js';
import { notifyByEmail } from './email/notify.js';
import { pooled } from './pooled.js';
import {
    TeacherRequestsCollection,
    decidable,
    isTeacherRequest,
} from './teacherRequest.js';

/** How many accounts are changed at once, as class creation does. */
const AtOnce = 8;

/**
 * Approve or deny requests to teach, as many as a page of the queue holds.
 *
 * The claim is given before the request is marked, so a run cut off between
 * the two leaves a request that is still waiting and can be approved again.
 */
export default async function decideTeacherRequests(
    request: CallableRequest<DecideTeacherRequestsInputs>,
): Promise<DecideTeacherRequestsOutput> {
    const caller = request.auth?.uid;
    if (caller === undefined || !hasClaim(request.auth?.token, 'admin'))
        throw new HttpsError(
            'permission-denied',
            'Only an administrator may decide a request to teach.',
        );
    const uids = decidable(request.data?.uids);
    const approve = request.data?.approve;
    if (uids === undefined || typeof approve !== 'boolean')
        throw new HttpsError(
            'invalid-argument',
            'Expected uids and a decision.',
        );

    const db = getFirestore();
    const auth = getAuth();
    const now = Date.now();
    const { results, failed } = await pooled(uids, AtOnce, async (uid) => {
        const ref = db.collection(TeacherRequestsCollection).doc(uid);
        const stored: unknown = (await ref.get()).data();
        // Decided already, by another superuser or an earlier press.
        if (!isTeacherRequest(stored) || stored.status !== 'pending')
            return undefined;
        if (approve) {
            const user = await auth.getUser(uid);
            // Spread what they hold: the claims object is replaced whole.
            const { claims } = nextClaims(
                user.customClaims,
                { teacher: true },
                { caller, subject: uid },
            );
            await writeClaims(uid, claims);
        }
        await ref.update({
            status: approve ? 'approved' : 'denied',
            decided: now,
            decidedBy: caller,
        });
        return uid;
    });
    const decided = results.filter((uid) => uid !== undefined);
    // The page asks for the queue again when fewer were decided than named.
    if (failed) console.error('Could not decide every request to teach');

    // Only an approval is mailed. A denial is shown on the page they asked
    // from, where they can ask again.
    if (approve && decided.length > 0)
        await notifyByEmail(decided, 'decisions', (who) =>
            teacherApproved(who.locale),
        ).catch((error) =>
            console.error('Could not mail approved teachers', error),
        );
    return { decided };
}
