import { expect, test } from 'vitest';
import { countAfter, storedCount, utcDay } from './dailyCount.js';

test('a day is its UTC date', () => {
    expect(utcDay(new Date('2026-12-23T23:59:59Z'))).toBe('2026-12-23');
});

test('a count from today accumulates up to the limit and no further', () => {
    const today = '2026-12-23';
    expect(countAfter({ day: today, count: 3 }, today, 1, 5)).toEqual({
        day: today,
        count: 4,
    });
    expect(countAfter({ day: today, count: 4 }, today, 1, 5)).toEqual({
        day: today,
        count: 5,
    });
    expect(countAfter({ day: today, count: 5 }, today, 1, 5)).toBeUndefined();
    // Several at once are refused whole rather than partly counted.
    expect(countAfter({ day: today, count: 3 }, today, 3, 5)).toBeUndefined();
});

test('a count from an earlier day counts for nothing', () => {
    expect(
        countAfter({ day: '2026-12-22', count: 99 }, '2026-12-23', 1, 5),
    ).toEqual({ day: '2026-12-23', count: 1 });
});

test('a missing or malformed stored count reads as nothing used', () => {
    expect(storedCount(undefined)).toEqual({ day: '', count: 0 });
    expect(storedCount('nonsense')).toEqual({ day: '', count: 0 });
    expect(storedCount({ day: 5, count: 'many' })).toEqual({
        day: '',
        count: 0,
    });
    expect(storedCount({ day: '2026-12-23', count: 2 })).toEqual({
        day: '2026-12-23',
        count: 2,
    });
});
