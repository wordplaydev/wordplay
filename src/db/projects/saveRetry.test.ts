import { expect, test } from 'vitest';
import nextSaveRetryDelay, {
    FirstPublishRetryMs,
    FirstSaveRetryMs,
    MaxPublishRetryMs,
    MaxSaveRetryMs,
    MaxSaveWaitMs,
    nextPublishRetryDelay,
    nextSaveDelay,
    reconnectDelay,
    ReconnectSpreadMs,
    SaveQuietMs,
} from './saveRetry';

/** The longest a roll can make a delay. */
const top = () => 1;

test('the first retry waits the base delay', () => {
    expect(nextSaveRetryDelay(0, top)).toBe(FirstSaveRetryMs);
});

test('each attempt waits twice as long, up to the ceiling', () => {
    expect(nextSaveRetryDelay(1, top)).toBe(FirstSaveRetryMs * 2);
    expect(nextSaveRetryDelay(2, top)).toBe(FirstSaveRetryMs * 4);
    expect(nextSaveRetryDelay(3, top)).toBe(FirstSaveRetryMs * 8);
});

test('a long outage settles at the ceiling rather than growing', () => {
    for (const attempt of [4, 10, 100, 1000])
        expect(nextSaveRetryDelay(attempt, top)).toBe(MaxSaveRetryMs);
});

test('devices that failed together do not all retry together', () => {
    // A backend that is unreachable fails a whole school in one second.
    expect(nextSaveRetryDelay(2, () => 0.1)).not.toBe(
        nextSaveRetryDelay(2, () => 0.9),
    );
    for (const roll of [0, 0.5, 1, Number.NaN, -3, 7]) {
        const delay = nextSaveRetryDelay(2, () => roll);
        expect(delay).toBeGreaterThanOrEqual(FirstSaveRetryMs * 2);
        expect(delay).toBeLessThanOrEqual(FirstSaveRetryMs * 4);
    }
});

test('what waited on a connection is sent over a few seconds, not at once', () => {
    expect(reconnectDelay(() => 0)).toBe(SaveQuietMs);
    expect(reconnectDelay(top)).toBe(SaveQuietMs + ReconnectSpreadMs);
    expect(reconnectDelay(() => Number.NaN)).toBe(
        SaveQuietMs + ReconnectSpreadMs,
    );
});

test('the schedule never returns something unusable', () => {
    // A counter that was never reset, or one that overflowed, must not become a
    // timer that never fires — the failure mode this whole module exists to fix.
    for (const attempt of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        const delay = nextSaveRetryDelay(attempt);
        expect(Number.isFinite(delay)).toBe(true);
        expect(delay).toBeGreaterThanOrEqual(FirstSaveRetryMs / 2);
        expect(delay).toBeLessThanOrEqual(MaxSaveRetryMs);
    }
});

test('a save waits for a pause in typing', () => {
    expect(nextSaveDelay(5_000, 5_000)).toBe(SaveQuietMs);
    expect(nextSaveDelay(9_000, 5_000)).toBe(SaveQuietMs);
});

test('continuous typing is saved by the maximum wait', () => {
    // Half a second of the wait is left, so the pause is cut to that...
    expect(nextSaveDelay(5_000 + MaxSaveWaitMs - 500, 5_000)).toBe(500);
    // ...and once it has passed, the save happens now.
    expect(nextSaveDelay(5_000 + MaxSaveWaitMs + 1, 5_000)).toBe(0);
    expect(nextSaveDelay(0, Number.NaN)).toBe(SaveQuietMs);
});

test('a failed publish backs off, doubling to a ceiling', () => {
    expect(nextPublishRetryDelay(0, top)).toBe(FirstPublishRetryMs);
    expect(nextPublishRetryDelay(1, top)).toBe(FirstPublishRetryMs * 2);
    expect(nextPublishRetryDelay(3, top)).toBe(FirstPublishRetryMs * 8);
    for (const attempt of [10, 1000, Number.POSITIVE_INFINITY])
        expect(nextPublishRetryDelay(attempt, top)).toBeLessThanOrEqual(
            MaxPublishRetryMs,
        );
});

test('the backoff is jittered within the upper half of its step', () => {
    for (const attempt of [0, 2, 5, 50])
        for (const roll of [0, 0.25, 0.999, 1, -3, 7, Number.NaN]) {
            const ceiling = nextPublishRetryDelay(attempt, () => 1);
            const delay = nextPublishRetryDelay(attempt, () => roll);
            expect(delay).toBeGreaterThanOrEqual(ceiling / 2);
            expect(delay).toBeLessThanOrEqual(ceiling);
        }
    // Two editors that failed together do not come back together.
    expect(nextPublishRetryDelay(2, () => 0.1)).not.toBe(
        nextPublishRetryDelay(2, () => 0.9),
    );
});
