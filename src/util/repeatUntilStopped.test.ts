import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { repeatUntilStopped } from '#util/deferToIdle.ts';

const Delay = 250;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('runs immediately, then once per delay', () => {
    const fn = vi.fn();
    const stop = repeatUntilStopped(fn, Delay);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(Delay * 4);
    expect(fn).toHaveBeenCalledTimes(5);
    stop();
});

test('stopping ends the chain and leaves no timer pending', () => {
    const fn = vi.fn();
    const stop = repeatUntilStopped(fn, Delay);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(Delay * 10);
    expect(fn).toHaveBeenCalledTimes(1);
});

test('two chains stopped independently leave nothing running', () => {
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = repeatUntilStopped(first, Delay);
    const stopSecond = repeatUntilStopped(second, Delay);
    stopFirst();
    vi.advanceTimersByTime(Delay * 2);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(3);
    stopSecond();
    expect(vi.getTimerCount()).toBe(0);
});

test('stopping from inside fn ends the chain', () => {
    let stop = () => {};
    let calls = 0;
    stop = repeatUntilStopped(() => {
        calls++;
        if (calls === 2) stop();
    }, Delay);
    vi.advanceTimersByTime(Delay * 5);
    expect(calls).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
});
