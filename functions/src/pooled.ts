/**
 * Run `work` over `items`, at most `limit` at a time, and answer in the order
 * of `items`.
 *
 * Once one piece of work fails no new one is started, and the ones already
 * running are waited for, so the caller's cleanup sees everything that was
 * made. A slot holds `undefined` when its work failed or was never started.
 */
export async function pooled<Item, Result>(
    items: readonly Item[],
    limit: number,
    work: (item: Item, index: number) => Promise<Result>,
): Promise<{ results: (Result | undefined)[]; failed: boolean }> {
    const results: (Result | undefined)[] = items.map(() => undefined);
    let next = 0;
    let failed = false;

    const lane = async () => {
        while (!failed) {
            const index = next++;
            if (index >= items.length) return;
            const item = items[index];
            if (item === undefined) continue;
            try {
                results[index] = await work(item, index);
            } catch {
                failed = true;
            }
        }
    };

    await Promise.all(
        Array.from(
            { length: Math.max(1, Math.min(limit, items.length)) },
            lane,
        ),
    );
    return { results, failed };
}
