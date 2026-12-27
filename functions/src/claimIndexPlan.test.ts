import { describe, expect, test } from 'vitest';
import { holdsAny, indexRepairs, sameClaims } from './claimIndexPlan.js';

const none = { admin: false, mod: false, teacher: false, banned: false };
const teacher = { ...none, teacher: true };
const admin = { ...none, admin: true };

describe('bringing the index back in step with Auth', () => {
    test('an index that agrees is left alone', () => {
        const held = new Map([['a', teacher]]);
        expect(indexRepairs(held, new Map([['a', { ...teacher }]]))).toEqual({
            write: [],
            remove: [],
        });
    });

    test('a holder the index never heard of is written', () => {
        expect(indexRepairs(new Map([['a', admin]]), new Map())).toEqual({
            write: [['a', admin]],
            remove: [],
        });
    });

    test('a holder whose claims changed outside the app is rewritten', () => {
        expect(
            indexRepairs(new Map([['a', admin]]), new Map([['a', teacher]])),
        ).toEqual({ write: [['a', admin]], remove: [] });
    });

    test('someone who holds nothing any more is removed', () => {
        expect(indexRepairs(new Map(), new Map([['a', teacher]]))).toEqual({
            write: [],
            remove: ['a'],
        });
    });
});

test('holding nothing is not a place in the index', () => {
    expect(holdsAny(none)).toBe(false);
    expect(holdsAny({ ...none, banned: true })).toBe(true);
    expect(sameClaims(teacher, { ...teacher })).toBe(true);
    expect(sameClaims(teacher, admin)).toBe(false);
});
