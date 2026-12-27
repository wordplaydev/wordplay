import { expect, test } from 'vitest';
import oneAtATime from './oneAtATime';

/** A run that finishes when told to, counting how many are under way. */
function controlled() {
    const finish: (() => void)[] = [];
    let under = 0;
    let most = 0;
    let started = 0;
    const run = () => {
        started++;
        most = Math.max(most, ++under);
        return new Promise<void>((resolve) =>
            finish.push(() => {
                under--;
                resolve();
            }),
        );
    };
    return {
        run,
        finish: (index: number) => finish[index]?.(),
        most: () => most,
        started: () => started,
    };
}

test('a call made during a run waits for it, and shares the run after', async () => {
    // A save that outlasted the pause between saves was joined by the next,
    // and the two sent the same projects.
    const work = controlled();
    const save = oneAtATime(work.run);
    const first = save();
    const second = save();
    const third = save();
    expect(third).toBe(second);
    expect(work.started()).toBe(1);

    work.finish(0);
    await first;
    await Promise.resolve();
    await Promise.resolve();
    expect(work.started()).toBe(2);
    // The run that follows is one a later call may wait behind in turn.
    const fourth = save();
    expect(fourth).not.toBe(second);
    work.finish(1);
    await second;
    await Promise.resolve();
    await Promise.resolve();
    work.finish(2);
    await fourth;
    expect(work.started()).toBe(3);
    expect(work.most()).toBe(1);
});

test('a run that fails does not stop the one waiting behind it', async () => {
    let calls = 0;
    const save = oneAtATime(() =>
        ++calls === 1 ? Promise.reject(new Error('lost')) : Promise.resolve(),
    );
    const first = save();
    const second = save();
    await expect(first).rejects.toThrow('lost');
    await expect(second).resolves.toBeUndefined();
    expect(calls).toBe(2);
    // And nothing is left waiting.
    await save();
    expect(calls).toBe(3);
});
