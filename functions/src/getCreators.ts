import { getAuth, type UserIdentifier } from 'firebase-admin/auth';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { getHandles } from './handles.js';
import { usernameFromEmail } from './username.js';
import { getFirestore } from 'firebase-admin/firestore';
import { PublicNamesCollection, publicNameOf } from './publicName.js';

export type UserMatch = {
    uid: string;
    name: string | null;
    /**
     * The creator's username (#628): their handle when they have one, and
     * otherwise the local part of their synthesized address, which is where a
     * username lived before handles existed.
     *
     * Null only for an email account made before handles, which cannot happen
     * — email sign-up did not exist — so in practice this is always a name.
     *
     * There is deliberately no `email` field. This callable is unauthenticated,
     * because a gallery page has to name a project's owner to a visitor who
     * isn't signed in — so anything it returns is public. It used to return
     * addresses, and Creator.getUsername rendered them verbatim.
     */
    username: string | null;
};

/** The most creators one call may ask about. */
const MAX_CREATORS = 500;

/** Admin Auth's getUsers() accepts at most 100 identifiers per call, so chunk
 *  larger requests (e.g. a classroom gallery with >100 participants). */
const GET_USERS_LIMIT = 100;

export default async function getCreators(
    request: CallableRequest<UserIdentifier[]>,
): Promise<UserMatch[]> {
    // Uids only. Looking someone up by address goes through findCreator, which
    // requires a signed-in caller and answers a uid alone — so an address can
    // still find someone, but can never be used to read one back.
    // A gallery page names its participants in one call; a class is a few
    // dozen. Bounded so one unauthenticated request can't ask Auth for
    // everyone.
    if (!Array.isArray(request.data) || request.data.length > MAX_CREATORS)
        throw new HttpsError('invalid-argument', 'Too many creators.');
    const identifiers = request.data.filter(
        (id): id is { uid: string } =>
            typeof id === 'object' && id !== null && 'uid' in id,
    );
    const chunks: UserIdentifier[][] = [];
    for (let i = 0; i < identifiers.length; i += GET_USERS_LIMIT)
        chunks.push(identifiers.slice(i, i + GET_USERS_LIMIT));

    const results = await Promise.all(
        chunks.map((chunk) => getAuth().getUsers(chunk)),
    );

    const users = results.flatMap((result) => result.users);
    // One batched read for every handle, rather than one per creator: a gallery
    // page resolves a hundred of these at once.
    const handles = await getHandles(users.map((user) => user.uid));

    const matches: UserMatch[] = [];
    for (const user of users)
        matches.push({
            uid: user.uid,
            name: user.displayName ?? null,
            username:
                handles.get(user.uid)?.username ??
                usernameFromEmail(user.email ?? '') ??
                null,
        });
    await publish(matches);
    return matches;
}

/**
 * Leave each account found a document a client can read for itself next time.
 *
 * A client asks here only about accounts that have none, which is every account
 * made before these documents existed, so this is what fills them in: once an
 * account, the first time anyone needs its name. A failure costs only that.
 */
async function publish(matches: UserMatch[]): Promise<void> {
    const db = getFirestore();
    const batch = db.batch();
    let writes = 0;
    for (const match of matches) {
        const name = publicNameOf(match);
        if (name === undefined) continue;
        batch.set(db.collection(PublicNamesCollection).doc(match.uid), name);
        writes += 1;
    }
    if (writes === 0) return;
    await batch
        .commit()
        .catch((error: unknown) =>
            console.error('Could not publish names', error),
        );
}
