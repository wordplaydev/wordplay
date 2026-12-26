import { describe, expect, test } from 'vitest';
import { namedOn, turn } from './digestRotation.js';

describe('turn', () => {
    test('everyone goes when they fit, and nothing is remembered', () => {
        expect(turn(['b', 'a'], 'a', 5)).toEqual({
            now: ['a', 'b'],
            next: undefined,
        });
    });

    test('successive runs reach everyone', () => {
        const ids = ['a', 'b', 'c', 'd', 'e'];
        const first = turn(ids, undefined, 2);
        const second = turn(ids, first.next, 2);
        const third = turn(ids, second.next, 2);
        expect(first.now).toEqual(['a', 'b']);
        expect(second.now).toEqual(['c', 'd']);
        // Wraps past the end without naming anyone twice in a run.
        expect(third.now).toEqual(['e', 'a']);
    });

    test('a place that no longer exists starts after where it was', () => {
        expect(turn(['a', 'c', 'd'], 'b', 2).now).toEqual(['c', 'd']);
        expect(turn(['a', 'b', 'c'], 'z', 2).now).toEqual(['a', 'b']);
    });
});

describe('namedOn', () => {
    test('counts each report once per person and passes over bad lists', () => {
        const counts = namedOn([['a', 'b'], ['a', 'a'], undefined, 'a', [3]]);
        expect(counts.get('a')).toBe(2);
        expect(counts.get('b')).toBe(1);
        expect(counts.size).toBe(2);
    });
});
