import { createHash } from 'crypto';
import { isRecord } from './shared/guards.js';
import { getFirestore } from 'firebase-admin/firestore';

/**
 * How often our own mail sender may be aimed at one address, and how much one
 * caller may send in total (#628).
 *
 * Without this, `sendSigninLink` is a spam cannon anyone can point at anyone:
 * it takes an arbitrary address and sends mail to it. App Check attests that
 * the caller is a real Wordplay client, which stops a script — it does not stop
 * a browser.
 *
 * Keys are salted hashes, never the address or IP itself. This collection
 * exists to protect people from unwanted mail; it must not itself become a list
 * of who has asked for a link, and firestore.rules makes it readable by nobody.
 */

export const ThrottleCollection = 'signinThrottle';

/** Per address: enough to cope with a link landing in spam and trying again,
 *  far short of enough to bother someone with. */
const PerAddressHour = 3;
const PerAddressDay = 10;
/** Per caller: a school, or a whole district, is one IP, and thirty links an
 *  hour was one class signing in once. It bounds spraying many different
 *  addresses, which the per-address caps can't see. */
const PerIpHour = 300;

/** Password accounts made from one address. A school, or a whole district,
 *  is one IP, and a class joins in the same ten minutes, so this allows some
 *  thirty classes an hour, tries at a taken name included; it exists to stop
 *  one machine minting accounts without end, which is what every per-account
 *  limit elsewhere would otherwise be multiplied by. */
const PerIpSignupHour = 1000;
const PerIpSignupDay = 5000;

const Hour = 60 * 60 * 1000;
const Day = 24 * Hour;

export type ThrottleRecord = { v: 1; sent: number[] };

/** Whether a stored document is a throttle record. */
export function isThrottleRecord(value: unknown): value is ThrottleRecord {
    return (
        isRecord(value) &&
        value.v === 1 &&
        Array.isArray(value.sent) &&
        value.sent.every((at) => typeof at === 'number')
    );
}

function key(kind: 'e' | 'i' | 'p', value: string, pepper: string): string {
    return `${kind}:${createHash('sha256')
        .update(`${pepper}:${value}`)
        .digest('hex')}`;
}

/** Count entries inside a window, so a burst and a slow drip are told apart. */
function within(sent: number[], now: number, window: number): number {
    return sent.filter((at) => now - at < window).length;
}

/**
 * Record an attempt, or report that it is over a cap.
 *
 * Address and IP are checked in one transaction each rather than together: a
 * caller over their IP cap should not consume the address's allowance, so the
 * IP is checked first and the address is only recorded once the IP passes.
 */
export async function allowSigninLink(
    email: string,
    ip: string | undefined,
    pepper: string,
    now: number = Date.now(),
): Promise<boolean> {
    if (
        ip !== undefined &&
        !(await bump(key('i', ip, pepper), now, [[Hour, PerIpHour]]))
    )
        return false;
    return bump(key('e', email.trim().toLowerCase(), pepper), now, [
        [Hour, PerAddressHour],
        [Day, PerAddressDay],
    ]);
}

/** Record a password sign-up from this caller, or report it over the cap. A
 *  request with no address is allowed, as for a sign-in link. */
export async function allowPasswordSignup(
    ip: string | undefined,
    pepper: string,
    now: number = Date.now(),
): Promise<boolean> {
    if (ip === undefined) return true;
    return bump(key('p', ip, pepper), now, [
        [Hour, PerIpSignupHour],
        [Day, PerIpSignupDay],
    ]);
}

async function bump(
    id: string,
    now: number,
    caps: [window: number, limit: number][],
): Promise<boolean> {
    const document = getFirestore().collection(ThrottleCollection).doc(id);
    return getFirestore().runTransaction(async (transaction) => {
        const snapshot = await transaction.get(document);
        const stored = snapshot.data();
        // Trimmed to the longest window asked about on every write, so the
        // array can't grow without bound for an address someone keeps
        // hammering, and a school's record holds an hour of links, not a day.
        // A record that can't be read starts over, which only ever loosens
        // the throttle.
        const longest = Math.max(...caps.map(([window]) => window));
        const sent = (isThrottleRecord(stored) ? stored.sent : []).filter(
            (at) => now - at < longest,
        );
        for (const [window, limit] of caps)
            if (within(sent, now, window) >= limit) return false;
        transaction.set(document, {
            v: 1,
            sent: [...sent, now],
        } satisfies ThrottleRecord);
        return true;
    });
}
