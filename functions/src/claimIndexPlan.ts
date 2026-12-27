import type { ClaimSet } from './shared/index.js';

/**
 * What the index of privilege holders should say, with nothing around it.
 *
 * A custom claim is not a field any query reaches, so listing who holds one
 * meant reading every account. `claimHolders/{uid}` is a copy of each holder's
 * claims that a query can reach. Auth stays the truth; this file decides how
 * the copy is brought back in step with it. It reaches no Firebase package, so
 * a root test can import it.
 */

export const ClaimHoldersCollection = 'claimHolders';

/** Where the index records that it was built from every account at least once.
 *  Until then nothing may trust it to be complete. */
export const ClaimIndexMarker = 'meta/claimIndex';

/** How many teachers one listing holds. Superusers, moderators and anyone who
 *  lost sharing are always listed whole; there are few of them. */
export const TeacherListLimit = 200;

/** Whether someone holds anything worth a place in the index. */
export function holdsAny(claims: ClaimSet): boolean {
    return claims.admin || claims.mod || claims.teacher || claims.banned;
}

/** Whether two sets say the same. */
export function sameClaims(a: ClaimSet, b: ClaimSet): boolean {
    return (
        a.admin === b.admin &&
        a.mod === b.mod &&
        a.teacher === b.teacher &&
        a.banned === b.banned
    );
}

/**
 * What to write and what to delete so the index says what Auth says.
 *
 * `held` is every account that holds something, as Auth has it; `indexed` is
 * the index as it stands.
 */
export function indexRepairs(
    held: ReadonlyMap<string, ClaimSet>,
    indexed: ReadonlyMap<string, ClaimSet>,
): { write: [string, ClaimSet][]; remove: string[] } {
    const write: [string, ClaimSet][] = [];
    for (const [uid, claims] of held) {
        const copy = indexed.get(uid);
        if (copy === undefined || !sameClaims(copy, claims))
            write.push([uid, claims]);
    }
    const remove = [...indexed.keys()].filter((uid) => !held.has(uid));
    return { write, remove };
}
