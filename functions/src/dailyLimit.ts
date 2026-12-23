import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { countAfter, storedCount, utcDay } from './dailyCount.js';

/**
 * How many times a day one account may do each thing that costs money, sends
 * mail, mints accounts, or writes somewhere outside the project.
 *
 * Each is far above what one person does by hand in a day and far below what a
 * script does in a minute: the point is that an account, once made, cannot be
 * turned into an unbounded bill or an unbounded stream of mail. App Check is
 * what makes minting more accounts to multiply these expensive.
 */
export const DailyLimits = {
    /** Reading-level checks, each an Opus call. */
    analysis: 200,
    /** Reports, each of which notifies and mails a subject's reviewers. */
    report: 30,
    /** Username changes, each of which leaves a reservation behind for good. */
    username: 5,
    /** Classes created, each minting up to fifty accounts. */
    classes: 10,
    /** Student accounts added to existing classes. */
    students: 200,
    /** Localization submissions, each a GitHub pull request and an Opus review. */
    localization: 20,
    /** Requests for a new locale, each a GitHub issue. */
    localeRequest: 5,
} as const;

export type LimitedAction = keyof typeof DailyLimits;

/**
 * Count one more `action` by `uid` today, throwing `resource-exhausted` when the
 * day's allowance is spent.
 *
 * Counted before the work rather than after, for the reason the translation
 * budget charges first: concurrent requests each pass through this transaction,
 * so they cannot race past the counter while the work is under way. Stored on
 * `usage/{uid}`, which no client can write.
 */
export async function countAgainstDailyLimit(
    uid: string,
    action: LimitedAction,
    amount = 1,
    now: Date = new Date(),
): Promise<void> {
    const db = getFirestore();
    const reference = db.collection('usage').doc(uid);
    const today = utcDay(now);
    const limit = DailyLimits[action];
    await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        const next = countAfter(
            storedCount(snapshot.data()?.[action]),
            today,
            amount,
            limit,
        );
        if (next === undefined)
            throw new HttpsError(
                'resource-exhausted',
                'Daily limit reached. Try again tomorrow.',
                { action, limit },
            );
        transaction.set(reference, { [action]: next }, { merge: true });
    });
}

/** The same count, for a callable that answers with an error of its own shape
 *  rather than throwing: false when the day's allowance is spent. */
export async function withinDailyLimit(
    uid: string,
    action: LimitedAction,
    amount = 1,
): Promise<boolean> {
    try {
        await countAgainstDailyLimit(uid, action, amount);
        return true;
    } catch (error) {
        if (error instanceof HttpsError && error.code === 'resource-exhausted')
            return false;
        throw error;
    }
}
