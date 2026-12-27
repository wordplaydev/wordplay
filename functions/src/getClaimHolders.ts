import { getAuth } from 'firebase-admin/auth';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import type { ClaimHolder, GetClaimHoldersOutput } from 'shared-types';
import { claimHolders } from './claimIndex.js';
import { hasClaim } from './claims.js';
import { getHandles } from './handles.js';
import { usernameFromEmail } from './username.js';

/** Firebase Auth's ceiling for one `getUsers` call. */
const AuthBatchSize = 100;

/**
 * Everyone who holds a privilege.
 *
 * Read from `claimHolders`, the copy of each holder's claims that a query can
 * reach. This used to page all of Auth on every visit, since a custom claim is
 * not a field any query reaches. Claims are shown as stored, never as implied:
 * the page this feeds is an editor, and a superuser's `mod` box already ticked
 * would mean unticking it appeared to do nothing.
 */
export default async function getClaimHolders(
    request: CallableRequest<void>,
): Promise<GetClaimHoldersOutput> {
    if (!hasClaim(request.auth?.token, 'admin'))
        throw new HttpsError(
            'permission-denied',
            'Only an administrator may see who holds a privilege.',
        );

    const { holders: indexed, moreTeachers } = await claimHolders();
    const uids = [...indexed.keys()];
    const auth = getAuth();
    const emails = new Map<string, string | null>();
    for (let start = 0; start < uids.length; start += AuthBatchSize) {
        const users = await auth.getUsers(
            uids.slice(start, start + AuthBatchSize).map((uid) => ({ uid })),
        );
        for (const user of users.users)
            emails.set(user.uid, user.email ?? null);
    }
    // An account deleted since it was indexed has no address and is left out;
    // the weekly repair takes it off the index.
    const found = [...indexed]
        .filter(([uid]) => emails.has(uid))
        .map(([uid, claims]) => ({
            uid,
            email: emails.get(uid) ?? null,
            claims,
        }));

    // One batched read for every handle rather than one per holder, the way
    // getCreators resolves a gallery page's worth of names.
    const handles = await getHandles(found.map((holder) => holder.uid));
    const holders: ClaimHolder[] = found.map((holder) => ({
        uid: holder.uid,
        username:
            handles.get(holder.uid)?.username ??
            usernameFromEmail(holder.email ?? '') ??
            null,
        email: holder.email,
        claims: holder.claims,
    }));
    return { holders, moreTeachers };
}
