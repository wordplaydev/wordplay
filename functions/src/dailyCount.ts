/**
 * How many times a creator has done something today, and whether once more
 * fits.
 *
 * Deliberately dependency-free, like `translationDay.ts`: the arithmetic is the
 * part worth testing, and a test can only run it if importing it doesn't drag
 * in the Firebase runtime. `dailyLimit.ts` is the half that reads and writes.
 */

/** What is stored per kind of action, under `usage/{uid}.<kind>`. */
export type DailyCount = { day: string; count: number };

/** The UTC day of a moment, as `YYYY-MM-DD`. UTC rather than the creator's own
 *  zone because these limits bound abuse, not a creator's working day, and a
 *  day key from an untrusted zone is one more thing to get right. */
export function utcDay(at: Date): string {
    return at.toISOString().slice(0, 10);
}

/** The stored count, tolerating absence and any shape a hand-edited document
 *  might have. */
export function storedCount(data: unknown): DailyCount {
    if (typeof data !== 'object' || data === null) return { day: '', count: 0 };
    const day = 'day' in data && typeof data.day === 'string' ? data.day : '';
    const count =
        'count' in data &&
        typeof data.count === 'number' &&
        Number.isFinite(data.count)
            ? data.count
            : 0;
    return { day, count };
}

/**
 * The count after `amount` more today, or `undefined` when that would pass
 * `limit`. A stored count from an earlier day counts for nothing.
 */
export function countAfter(
    stored: DailyCount,
    today: string,
    amount: number,
    limit: number,
): DailyCount | undefined {
    const used = stored.day === today ? stored.count : 0;
    return used + amount > limit
        ? undefined
        : { day: today, count: used + amount };
}
