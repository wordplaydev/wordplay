import { describe, expect, test } from 'vitest';
import { pooled } from './pooled.js';

describe('bounded parallel work', () => {
    test('answers in the order it was asked, whatever finishes first', async () => {
        const { results, failed } = await pooled(
            [30, 10, 20],
            3,
            async (ms) => {
                await new Promise((done) => setTimeout(done, ms));
                return ms * 2;
            },
        );
        expect(failed).toBe(false);
        expect(results).toEqual([60, 20, 40]);
    });

    test('never runs more than the limit at once', async () => {
        let running = 0;
        let most = 0;
        await pooled(
            Array.from({ length: 20 }, (_, i) => i),
            4,
            async () => {
                running++;
                most = Math.max(most, running);
                await new Promise((done) => setTimeout(done, 1));
                running--;
            },
        );
        expect(most).toBe(4);
    });

    test('a failure starts nothing new and keeps what was made', async () => {
        const started: number[] = [];
        const { results, failed } = await pooled(
            [0, 1, 2, 3, 4, 5],
            2,
            async (n) => {
                started.push(n);
                // The failure lands while the other lane is still working.
                if (n === 1) throw new Error('no');
                await new Promise((done) => setTimeout(done, 1));
                return n;
            },
        );
        expect(failed).toBe(true);
        // The first pair ran; nothing after the failure was started.
        expect(started).toEqual([0, 1]);
        expect(results).toEqual([
            0,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
        ]);
    });

    test('nothing to do is not a failure', async () => {
        expect(await pooled([], 5, async () => 1)).toEqual({
            results: [],
            failed: false,
        });
    });
});
