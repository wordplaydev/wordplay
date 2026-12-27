/**
 * Runs `run` one call at a time. A call made while one is running gets the
 * single run that follows it, shared with every other call made meanwhile:
 * that run starts after all of them, so it does what each asked for, and work
 * that keeps being asked for while a run is stuck never queues more than one.
 */
export default function oneAtATime(
    run: () => Promise<void>,
): () => Promise<void> {
    let running: Promise<void> | undefined;
    let next: Promise<void> | undefined;

    function start(): Promise<void> {
        const started = run();
        running = started;
        const finished = () => {
            if (running === started) running = undefined;
        };
        started.then(finished, finished);
        return started;
    }

    return () => {
        if (next !== undefined) return next;
        if (running === undefined) return start();
        const following = running
            .then(
                () => undefined,
                () => undefined,
            )
            .then(() => {
                next = undefined;
                return start();
            });
        next = following;
        return following;
    };
}
