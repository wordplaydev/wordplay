/**
 * Whose turn it is in a job that reaches a fixed number of people a run.
 *
 * Taking the first so many each run never reaches whoever sorts after them, so
 * a run starts after the last person the previous one reached and wraps.
 * Imports nothing, so the root test project can run it.
 */
export function turn(
    ids: readonly string[],
    after: string | undefined,
    count: number,
): { now: string[]; next: string | undefined } {
    const sorted = [...new Set(ids)].sort();
    // Everyone fits in one run, so there is no place to remember.
    if (sorted.length <= count) return { now: sorted, next: undefined };
    const found = sorted.findIndex((id) => after !== undefined && id > after);
    const start = found === -1 ? 0 : found;
    const now = Array.from(
        { length: count },
        (_, offset) => sorted[(start + offset) % sorted.length],
    ).filter((id): id is string => id !== undefined);
    return { now, next: now[now.length - 1] };
}

/**
 * How many open reports name each person, from the reports' own lists.
 *
 * Read from the work and not from every gallery's curators: almost no curator
 * has a report waiting, and finding the few that do read every gallery.
 */
export function namedOn(lists: readonly unknown[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const uid of new Set(list))
            if (typeof uid === 'string')
                counts.set(uid, (counts.get(uid) ?? 0) + 1);
    }
    return counts;
}
