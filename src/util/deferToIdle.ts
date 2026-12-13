/**
 * Run `fn` once the browser is idle, so non-critical background work (e.g.
 * opening secondary Firestore listeners on login) doesn't compete with the
 * critical path. Mirrors the requestIdleCallback-with-setTimeout-fallback
 * pattern in previewQueue.ts.
 *
 * Returns a cancel function. On the server (no `window`), `fn` runs
 * synchronously and the canceller is a no-op, preserving SSR/test behavior.
 *
 * A `timeout` is passed to requestIdleCallback so the work still runs on a
 * busy page that never reports idle.
 */
export default function deferToIdle(
    fn: () => void,
    timeout = 2000,
): () => void {
    if (typeof window === 'undefined') {
        fn();
        return () => {};
    }

    if (typeof window.requestIdleCallback === 'function') {
        const handle = window.requestIdleCallback(() => fn(), { timeout });
        return () => window.cancelIdleCallback(handle);
    }

    const handle = setTimeout(fn, 0);
    return () => clearTimeout(handle);
}

/**
 * Run `fn` now and then every `delay` milliseconds until the returned stop function is called.
 * Lives beside `deferToIdle` because both are cancellable background work that every page carries.
 */
export function repeatUntilStopped(fn: () => void, delay: number): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined = undefined;
    let stopped = false;
    function step() {
        if (stopped) return;
        fn();
        // fn may have stopped the chain itself.
        if (!stopped) timer = setTimeout(step, delay);
    }
    step();
    return () => {
        stopped = true;
        if (timer !== undefined) clearTimeout(timer);
    };
}
