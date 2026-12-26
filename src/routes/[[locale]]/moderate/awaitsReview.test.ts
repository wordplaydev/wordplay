import { unknownFlags, moderatedFlags } from '#db/projects/Moderation.ts';
import { expect, test } from 'vitest';
import { awaitsReview } from './awaitsReview';

test('a public project with an undecided flag awaits review', () => {
    expect(awaitsReview({ public: true, flags: unknownFlags() })).toBe(true);
});

test('a decided, private or missing project does not', () => {
    expect(awaitsReview({ public: true, flags: moderatedFlags() })).toBe(false);
    expect(awaitsReview({ public: false, flags: unknownFlags() })).toBe(false);
    expect(awaitsReview(undefined)).toBe(false);
    expect(awaitsReview({ public: true })).toBe(false);
});
