import { describe, expect, test } from 'vitest';
import { monitoringQuery, sumSeries, wasActive } from './usageStats';

const Now = Date.parse('2026-12-27T00:00:00Z');

describe('wasActive', () => {
    test('a refresh within 30 days counts', () => {
        expect(
            wasActive({ lastRefreshTime: '2026-12-20T00:00:00Z' }, Now),
        ).toBe(true);
    });
    test('the refresh wins over an older sign-in', () => {
        expect(
            wasActive(
                {
                    lastRefreshTime: '2026-12-20T00:00:00Z',
                    lastSignInTime: '2026-01-01T00:00:00Z',
                },
                Now,
            ),
        ).toBe(true);
    });
    test('a sign-in long ago does not', () => {
        expect(wasActive({ lastSignInTime: '2026-10-01T00:00:00Z' }, Now)).toBe(
            false,
        );
    });
    test('no times at all does not', () => {
        expect(wasActive({}, Now)).toBe(false);
    });
});

describe('sumSeries', () => {
    test('adds every point of every series', () => {
        expect(
            sumSeries({
                timeSeries: [
                    { points: [{ value: { int64Value: '100' } }] },
                    {
                        points: [
                            { value: { int64Value: '20' } },
                            { value: { doubleValue: 3 } },
                        ],
                    },
                ],
            }),
        ).toBe(123);
    });
    test('a response with no series means none were used', () => {
        expect(sumSeries({})).toBe(0);
    });
    test('something that is not a response is unknown', () => {
        expect(sumSeries('denied')).toBeUndefined();
        expect(sumSeries({ timeSeries: 'x' })).toBeUndefined();
    });
});

test('the query covers the 30 days before now', () => {
    const query = monitoringQuery('read_count', Now);
    expect(query.get('filter')).toBe(
        'metric.type="firestore.googleapis.com/document/read_count"',
    );
    expect(query.get('interval.startTime')).toBe('2026-11-27T00:00:00.000Z');
    expect(query.get('aggregation.alignmentPeriod')).toBe('2592000s');
});
