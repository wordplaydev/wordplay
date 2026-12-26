import { describe, expect, test } from 'vitest';
import {
    MaxTeacherRequestLength,
    TeacherRequestPage,
    decidable,
    isTeacherRequest,
    requestRefusal,
} from './teacherRequest.js';

const adult = {
    email: 'kim@school.example',
    emailVerified: true,
    emailEligibleOn: undefined,
};

describe('who may ask to teach', () => {
    test('someone with a verified mailbox who wrote something', () => {
        expect(requestRefusal(adult, 'Grade 6, Lincoln School', 0)).toBe(
            undefined,
        );
    });

    test.each([
        ['no address', { ...adult, email: undefined }],
        ['a username-only account', { ...adult, email: 'kim@u.wordplay.dev' }],
        ['an unverified address', { ...adult, emailVerified: false }],
        ['not yet old enough for mail', { ...adult, emailEligibleOn: 10 }],
    ])('not %s', (_, who) => {
        expect(requestRefusal(who, 'Grade 6', 5)).toBe('ineligible');
    });

    test('someone old enough since yesterday may', () => {
        expect(requestRefusal({ ...adult, emailEligibleOn: 4 }, 'x', 5)).toBe(
            undefined,
        );
    });

    test.each([
        ['nothing', ''],
        ['only spaces', '   '],
        ['too much', 'a'.repeat(MaxTeacherRequestLength + 1)],
        ['not text', 12],
    ])('%s is not a request', (_, about) => {
        expect(requestRefusal(adult, about, 0)).toBe('invalid');
    });
});

describe('a stored request', () => {
    const stored = { uid: 'a', about: 'x', status: 'pending', requested: 1 };
    test('is recognized', () => {
        expect(isTeacherRequest(stored)).toBe(true);
    });
    test('is refused with a status nobody writes', () => {
        expect(isTeacherRequest({ ...stored, status: 'maybe' })).toBe(false);
        expect(isTeacherRequest(undefined)).toBe(false);
    });
});

describe('who a decision names', () => {
    test('each account once', () => {
        expect(decidable(['a', 'b', 'a'])).toEqual(['a', 'b']);
    });
    test('refused when empty, too long, or holding something not an id', () => {
        expect(decidable([])).toBe(undefined);
        expect(decidable('a')).toBe(undefined);
        expect(decidable(['a', 3])).toBe(undefined);
        expect(decidable(['a/b'])).toBe(undefined);
        expect(
            decidable(
                Array.from(
                    { length: TeacherRequestPage + 1 },
                    (_, i) => `${i}`,
                ),
            ),
        ).toBe(undefined);
    });
});
