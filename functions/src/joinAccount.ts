import { getAuth } from 'firebase-admin/auth';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type {
    JoinAccountError,
    JoinAccountInputs,
    JoinAccountOutput,
} from 'shared-types';
import { emailEligibleOn } from './ageOfConsent.js';
import { isValidUsername } from './username.js';
import {
    assignUsername,
    releaseReservation,
    reserveUsername,
    unassignUsername,
} from './handles.js';
import { sendSigninEmail } from './signinEmail.js';
import { allowPasswordSignup, allowSigninLink } from './signinThrottle.js';
import { isMailableAddress, usernameEmail } from './username.js';
import { signinLinkSettings } from './signinEmail.js';

/**
 * Create an account (#628).
 *
 * Account creation runs here rather than through the client's
 * `createUserWithEmailAndPassword` for two reasons. It is the only way every
 * account can be guaranteed a username — the invariant the rest of #628 rests
 * on — and it is the only way account creation can be App Check enforced on day
 * one, since enforcement on Firebase Authentication itself is still Preview and
 * ships in monitor mode first. Minting accounts is what makes the per-creator
 * translation budget worth defeating (#1299).
 *
 * NOTHING IN `request.data` MAY BE LOGGED. A password, a birthday, and a region
 * all cross this function, and two of them are deliberately never stored — an
 * error path that echoed the request would put them in Cloud Logging forever.
 */

const MinimumPasswordLength = 6;

/**
 * Undo a half-made account, so a failure leaves nothing behind. Releasing the
 * reservation alone left the account standing, and the creator was told it
 * failed and then, on retry, that their own name was taken.
 */
async function undo(username: string, uid: string | undefined) {
    if (uid === undefined) return releaseReservation(username);
    await getAuth()
        .deleteUser(uid)
        .catch((error) => console.error('Could not undo an account', error));
    await unassignUsername(uid, username);
}

function fail(error: JoinAccountError): JoinAccountOutput {
    return { error };
}

export default async function joinAccount(
    request: CallableRequest<JoinAccountInputs>,
): Promise<JoinAccountOutput> {
    const { username, region, birthdate, password, email, locale } =
        request.data;
    const auth = getAuth();

    if (typeof username !== 'string' || !isValidUsername(username))
        return fail('username-invalid');

    const eligible = emailEligibleOn(birthdate, region);
    if (eligible === undefined) return fail('birthdate-invalid');

    // ——— A username and a password ———
    if (typeof password === 'string') {
        if (password.length < MinimumPasswordLength)
            return fail('password-invalid');

        if (
            !(await allowPasswordSignup(
                request.rawRequest.ip,
                process.env.THROTTLE_PEPPER ?? '',
            ))
        )
            return fail('throttled');

        // Hold the name first: it is the contended resource, and createUser
        // cannot run inside a Firestore transaction, so the reservation has to
        // be what decides a race between two people submitting the same name.
        const held = await reserveUsername(username).catch(
            () => 'failed' as const,
        );
        if (held !== 'reserved')
            return fail(held === 'taken' ? 'username-taken' : 'failed');

        // No custom token: the client holds the password and signs in with it,
        // which is also what lets a retry after a lost response find the
        // account instead of being told the name is taken.
        let uid: string | undefined;
        try {
            uid = (
                await auth.createUser({
                    email: usernameEmail(username),
                    password,
                })
            ).uid;
            await assignUsername(uid, username, {
                emailEligibleOn: eligible,
            });
            return { created: true };
        } catch (error) {
            // Never include the request in the message: it carries a password.
            console.error('Could not create a password account', error);
            await undo(username, uid);
            return fail('failed');
        }
    }

    // ——— A username and an email address ———
    if (typeof email === 'string') {
        if (!isMailableAddress(email)) return fail('email-invalid');
        // Defence in depth: the form already knows this from the mirrored table,
        // but a form is only a suggestion to anyone willing to skip it.
        if (eligible > Date.now()) return fail('not-eligible');

        const pepper = process.env.THROTTLE_PEPPER ?? '';
        if (!(await allowSigninLink(email, request.rawRequest.ip, pepper)))
            return fail('throttled');

        const existing = await auth
            .getUserByEmail(email)
            .catch(() => undefined);

        // An address that already has an account gets a plain sign-in link and
        // nothing is created. That is what keeps this endpoint from confirming
        // whether an address is registered — the answer below is identical
        // either way.
        let uid = existing?.uid;
        if (uid === undefined) {
            const held = await reserveUsername(username).catch(
                () => 'failed' as const,
            );
            if (held !== 'reserved')
                return fail(held === 'taken' ? 'username-taken' : 'failed');
            let made: string | undefined;
            try {
                made = (await auth.createUser({ email })).uid;
                await assignUsername(made, username, {
                    emailEligibleOn: eligible,
                });
                uid = made;
            } catch (error) {
                console.error('Could not create an email account', error);
                await undo(username, made);
                return fail('failed');
            }
        }

        try {
            const link = await auth.generateSignInWithEmailLink(
                email,
                signinLinkSettings(),
            );
            // The same answer for a new account and an existing one, so
            // saying the mail failed tells nobody which this was.
            if (!(await sendSigninEmail(email, link, locale)))
                return fail('failed');
        } catch (error) {
            console.error('Could not send a join link', error);
            return fail('failed');
        }
        return { sent: true };
    }

    return fail('failed');
}
