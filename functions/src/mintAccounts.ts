import { getAuth } from 'firebase-admin/auth';
import {
    assignUsername,
    releaseReservation,
    reserveUsername,
    unassignUsername,
} from './handles.js';
import { pooled } from './pooled.js';

/** How many accounts or names are in flight at once. One at a time, fifty
 *  students took most of a minute and a slow one timed the class out. */
const AtOnce = 8;

/**
 * Create accounts on a teacher's behalf (#1347), shared by `createClass` and
 * `addClassStudent`. All or nothing: a failure gives back every name and
 * account this call took.
 *
 * NOTHING passed here may be logged: it carries passwords.
 */

export type AccountToMint = {
    username: string;
    address: string;
    password?: string;
    /** The uid to create the account under. Chosen and recorded before
     *  anything is made, so a run that dies can be cleaned up by name. */
    uid?: string;
};

export type MintedAccount = { uid: string; username: string };

export type MintResult =
    | { made: MintedAccount[] }
    | { failure: 'taken'; username: string }
    | { failure: 'failed' };

/**
 * Delete accounts this module made, and their names. Deleting the accounts is
 * the half that used to be missing: releasing reservations left the Auth users
 * standing, and with a real address that is an account bound to a stranger's
 * mailbox.
 */
export async function undoAccounts(made: MintedAccount[]): Promise<void> {
    if (made.length > 0)
        await getAuth()
            .deleteUsers(made.map((m) => m.uid))
            .catch((error) =>
                console.error('Could not undo class accounts', error),
            );
    await pooled(made, AtOnce, (m) => unassignUsername(m.uid, m.username));
}

/** Make one account per entry, answered in order, or none at all. */
export async function mintAccounts(
    accounts: AccountToMint[],
    signin: 'password' | 'email',
    /** The teacher these accounts are made for. */
    madeBy: string,
): Promise<MintResult> {
    const auth = getAuth();
    const held: string[] = [];
    const made: MintedAccount[] = [];

    const rollback = async () => {
        await undoAccounts(made);
        await pooled(
            held.filter(
                (username) => !made.some((m) => m.username === username),
            ),
            AtOnce,
            releaseReservation,
        );
    };

    // Hold every name before creating anything (#628). Without reservations a
    // class username and a join-page username occupy two disjoint namespaces
    // that both render through Creator.getUsername, so two accounts could end
    // up showing the same name and owning characters called `alice/Cat`.
    const reservations = await pooled(accounts, AtOnce, async (account) => {
        const result = await reserveUsername(account.username).catch(
            () => 'failed' as const,
        );
        if (result === 'reserved') held.push(account.username);
        return result;
    });
    // The first name in roster order that was not held, so the teacher is
    // told the same name whichever request happened to finish first.
    const refused = accounts.find(
        (_, index) => reservations.results[index] !== 'reserved',
    );
    if (refused !== undefined) {
        await rollback();
        return { failure: 'taken', username: refused.username };
    }

    const creations = await pooled(accounts, AtOnce, async (account) => {
        const user = await auth.createUser({
            email: account.address,
            ...(account.password === undefined
                ? {}
                : { password: account.password }),
            ...(account.uid === undefined ? {} : { uid: account.uid }),
        });
        const minted = { uid: user.uid, username: account.username };
        made.push(minted);
        // `emailEligibleOn` only for a student given a real address. It
        // behaves exactly as absent does — both read as eligible — but
        // absent means "we never asked", and this is the per-student half
        // of the teacher's affirmation that they may.
        await assignUsername(
            user.uid,
            account.username,
            signin === 'email'
                ? { emailEligibleOn: Date.now(), madeBy }
                : { madeBy },
        );
        return minted;
    });
    const ordered = creations.results.filter((m) => m !== undefined);
    if (creations.failed || ordered.length !== accounts.length) {
        // Never log the accounts: they carry passwords.
        console.error('Could not create every class account');
        await rollback();
        return { failure: 'failed' };
    }

    return { made: ordered };
}
