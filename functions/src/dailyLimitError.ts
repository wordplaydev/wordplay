import { HttpsError } from 'firebase-functions/v2/https';
import {
    DailyLimits,
    withinDailyLimit,
    type LimitedAction,
} from './dailyLimit.js';

/** Count one more `action` by `uid` today, throwing `resource-exhausted` when
 *  the day's allowance is spent: the form a callable that throws wants. */
export async function countAgainstDailyLimit(
    uid: string,
    action: LimitedAction,
    amount = 1,
): Promise<void> {
    if (!(await withinDailyLimit(uid, action, amount)))
        throw new HttpsError(
            'resource-exhausted',
            'Daily limit reached. Try again tomorrow.',
            { action, limit: DailyLimits[action] },
        );
}
