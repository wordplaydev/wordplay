import { getFirestore } from 'firebase-admin/firestore';
import { countAfter, storedCount, utcDay } from './dailyCount.js';

/**
 * How many times a day one account may do each thing that costs money, sends
 * mail, mints accounts, or writes somewhere outside the project.
 *
 * Each is far above what one person does by hand in a day and far below what a
 * script does in a minute: the point is that an account, once made, cannot be
 * turned into an unbounded bill or an unbounded stream of mail. App Check is
 * what makes minting more accounts to multiply these expensive.
 *
 * This module imports nothing from `firebase-functions`: the root test run has
 * no `functions/node_modules`, and a handler a unit test imports reaches it.
 * The throwing form a callable wants is in dailyLimitError.ts.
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
    /** Student passwords a teacher changed. */
    passwords: 200,
    /** Requests to teach, each of which can mail the people who approve them. */
    teacherRequests: 5,
    /** Localization submissions, each a GitHub pull request and an Opus review. */
    localization: 20,
    /** Requests for a new locale, each a GitHub issue. */
    localeRequest: 5,
} as const;

export type LimitedAction = keyof typeof DailyLimits;

/**
 * Count one more `action` by `uid` today, answering false when the day's
 * allowance is spent.
 *
 * Counted before the work rather than after, for the reason the translation
 * budget charges first: concurrent requests each pass through this transaction,
 * so they cannot race past the counter while the work is under way. Stored on
 * `usage/{uid}`, which no client can write.
 */
export async function withinDailyLimit(
    uid: string,
    action: LimitedAction,
    amount = 1,
    now: Date = new Date(),
): Promise<boolean> {
    const db = getFirestore();
    const reference = db.collection('usage').doc(uid);
    const today = utcDay(now);
    const limit = DailyLimits[action];
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        const next = countAfter(
            storedCount(snapshot.data()?.[action]),
            today,
            amount,
            limit,
        );
        if (next === undefined) return false;
        transaction.set(reference, { [action]: next }, { merge: true });
        return true;
    });
}
