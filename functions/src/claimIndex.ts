import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { storedClaims } from './claimChanges.js';
import {
    ClaimHoldersCollection,
    ClaimIndexMarker,
    TeacherListLimit,
    holdsAny,
    indexRepairs,
} from './claimIndexPlan.js';
import type { ClaimName, ClaimSet } from './shared/index.js';

/** Admin Auth pages users at a thousand at a time. */
const AuthPage = 1000;

/** Firestore's ceiling for one batch. */
const BatchSize = 400;

/**
 * Set someone's claims and the index's copy of them.
 *
 * THE ONLY PLACE IN `functions/src` THAT MAY CALL `setCustomUserClaims`
 * (`claimIndexConvention.test.ts`): a claim written anywhere else is one the
 * roster and the review summaries do not know about until the weekly repair.
 * The claim goes first, since it is what the rules enforce; a failed copy
 * fails the call, and trying again writes both.
 */
export async function writeClaims(
    uid: string,
    claims: Record<string, unknown>,
): Promise<void> {
    await getAuth().setCustomUserClaims(uid, claims);
    const stored = storedClaims(claims);
    const ref = getFirestore().collection(ClaimHoldersCollection).doc(uid);
    if (holdsAny(stored)) await ref.set({ ...stored, updated: Date.now() });
    else await ref.delete();
}

/** Bring the index in step with every account, and mark it built. */
export async function rebuildClaimIndex(): Promise<{
    written: number;
    removed: number;
}> {
    const db = getFirestore();
    const auth = getAuth();

    const held = new Map<string, ClaimSet>();
    let page: string | undefined;
    do {
        const result = await auth.listUsers(AuthPage, page);
        for (const user of result.users) {
            const claims = storedClaims(user.customClaims);
            if (holdsAny(claims)) held.set(user.uid, claims);
        }
        page = result.pageToken;
    } while (page !== undefined);

    const collection = db.collection(ClaimHoldersCollection);
    const indexed = new Map<string, ClaimSet>();
    for (const doc of (await collection.get()).docs)
        indexed.set(doc.id, storedClaims(doc.data()));

    const { write, remove } = indexRepairs(held, indexed);
    const now = Date.now();
    const changes = [
        ...write.map(([uid, claims]) => ({ uid, claims })),
        ...remove.map((uid) => ({ uid, claims: undefined })),
    ];
    for (let start = 0; start < changes.length; start += BatchSize) {
        const batch = db.batch();
        for (const { uid, claims } of changes.slice(start, start + BatchSize))
            if (claims === undefined) batch.delete(collection.doc(uid));
            else batch.set(collection.doc(uid), { ...claims, updated: now });
        await batch.commit();
    }
    await db.doc(ClaimIndexMarker).set({ built: now });
    return { written: write.length, removed: remove.length };
}

/** Build the index if it never was: on a project that has just deployed this,
 *  and in the emulator, where the seed sets claims without it. */
async function ensureClaimIndex(): Promise<void> {
    const marker = await getFirestore().doc(ClaimIndexMarker).get();
    if (!marker.exists) await rebuildClaimIndex();
}

/** The uids that hold a claim as stored, up to `limit` of them. */
async function holding(
    claim: ClaimName,
    limit?: number,
): Promise<Map<string, ClaimSet>> {
    const query = getFirestore()
        .collection(ClaimHoldersCollection)
        .where(claim, '==', true);
    const found = await (
        limit === undefined ? query : query.limit(limit)
    ).get();
    return new Map(found.docs.map((doc) => [doc.id, storedClaims(doc.data())]));
}

/**
 * Everyone who holds a privilege, for the roster.
 *
 * Teachers are the one kind there can be thousands of, so they are listed up
 * to a limit and the answer says when there are more.
 */
export async function claimHolders(): Promise<{
    holders: Map<string, ClaimSet>;
    moreTeachers: boolean;
}> {
    await ensureClaimIndex();
    const [admins, mods, banned, teachers] = await Promise.all([
        holding('admin'),
        holding('mod'),
        holding('banned'),
        holding('teacher', TeacherListLimit + 1),
    ]);
    const listed = [...teachers].slice(0, TeacherListLimit);
    return {
        // Teachers last, so the few who run the place lead the list.
        holders: new Map([...admins, ...mods, ...banned, ...listed]),
        moreTeachers: teachers.size > TeacherListLimit,
    };
}

/** Everyone who reviews for the platform: moderators, and the superusers
 *  whose claim implies it. */
export async function platformReviewers(): Promise<string[]> {
    await ensureClaimIndex();
    const [admins, mods] = await Promise.all([
        holding('admin'),
        holding('mod'),
    ]);
    return [...new Set([...admins.keys(), ...mods.keys()])];
}
