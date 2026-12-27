/**
 * The parts of the daily usage statistics that need no Firebase, so they can be
 * tested without one.
 */

export const StatsCollection = 'stats';
export const PublicStatsDocument = 'public';
/** How far back "active" and Firestore's use reach. */
export const WindowDays = 30;
const DayMs = 24 * 60 * 60 * 1000;

/** Whether an account was used within the window, by its last token refresh or, failing that, its last sign-in. */
export function wasActive(
    metadata: { lastRefreshTime?: string | null; lastSignInTime?: string },
    now: number,
): boolean {
    const last = Date.parse(
        metadata.lastRefreshTime ?? metadata.lastSignInTime ?? '',
    );
    return !Number.isNaN(last) && now - last <= WindowDays * DayMs;
}

/** The Cloud Monitoring query for one Firestore metric summed over the window. */
export function monitoringQuery(metric: string, now: number): URLSearchParams {
    return new URLSearchParams({
        filter: `metric.type="firestore.googleapis.com/document/${metric}"`,
        'interval.startTime': new Date(now - WindowDays * DayMs).toISOString(),
        'interval.endTime': new Date(now).toISOString(),
        'aggregation.alignmentPeriod': `${WindowDays * 24 * 60 * 60}s`,
        'aggregation.perSeriesAligner': 'ALIGN_SUM',
        'aggregation.crossSeriesReducer': 'REDUCE_SUM',
    });
}

/** The sum of every point in a Monitoring time series response, or undefined if it isn't one. */
export function sumSeries(body: unknown): number | undefined {
    if (typeof body !== 'object' || body === null) return undefined;
    if (!('timeSeries' in body)) return 0;
    const list = body.timeSeries;
    if (!Array.isArray(list)) return undefined;
    let sum = 0;
    for (const row of list) {
        const points: unknown =
            typeof row === 'object' && row !== null && 'points' in row
                ? row.points
                : [];
        if (!Array.isArray(points)) continue;
        for (const point of points) {
            const value: unknown =
                typeof point === 'object' && point !== null && 'value' in point
                    ? point.value
                    : undefined;
            if (typeof value !== 'object' || value === null) continue;
            const number =
                'int64Value' in value
                    ? Number(value.int64Value)
                    : 'doubleValue' in value
                      ? Number(value.doubleValue)
                      : 0;
            if (Number.isFinite(number)) sum += number;
        }
    }
    return sum;
}
