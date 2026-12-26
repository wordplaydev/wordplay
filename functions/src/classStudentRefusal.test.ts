import { describe, expect, test } from 'vitest';
import {
    classStudentRefusal,
    MaxClassSize,
    passwordResetRefusal,
} from './classStudentRefusal.js';

/** Who may add a late student to a class, decided before any account exists. */
describe('classStudentRefusal', () => {
    const classy = {
        teachers: ['t1', 't2'],
        learners: ['s1', 's2'],
    };

    test('a teacher of a password class may add a student', () => {
        expect(classStudentRefusal(classy, 't2', true)).toBeUndefined();
    });

    test.each([
        ['no caller', classy, undefined, true],
        ['no teacher claim', classy, 't1', false],
        ['a teacher of another class', classy, 'someone', true],
    ])('refuses %s', (_, data, caller, claim) => {
        expect(classStudentRefusal(data, caller, claim)).toBe('not-teacher');
    });

    test('refuses an email class', () => {
        expect(
            classStudentRefusal(
                { ...classy, affirmation: { teacher: 't1', on: 1 } },
                't1',
                true,
            ),
        ).toBe('not-password-class');
    });

    test('refuses a full class', () => {
        const full = Array.from({ length: MaxClassSize }, (_, i) => `s${i}`);
        expect(
            classStudentRefusal({ ...classy, learners: full }, 't1', true),
        ).toBe('limit');
    });

    test('refuses a missing class', () => {
        expect(classStudentRefusal(undefined, 't1', true)).toBe('failed');
    });
});

/**
 * Who may change a student's password. A teacher can add any account to their
 * class, so being a learner in it must never be enough.
 */
describe('passwordResetRefusal', () => {
    const classy = { teachers: ['t1', 't2'], learners: ['s1', 's2'] };
    const theirs = { madeBy: 't1', usernameOnly: true };

    test('the teacher who made the account may change its password', () => {
        expect(
            passwordResetRefusal(classy, 't1', true, 's1', theirs),
        ).toBeUndefined();
    });

    test.each([
        ['no caller', undefined, true],
        ['no teacher claim', 't1', false],
        ['a teacher of another class', 'someone', true],
    ])('refuses %s', (_, caller, claim) => {
        expect(passwordResetRefusal(classy, caller, claim, 's1', theirs)).toBe(
            'not-teacher',
        );
    });

    test.each([
        [
            'an account that joined by itself and was added to the class',
            's1',
            { madeBy: undefined, usernameOnly: true },
        ],
        [
            'an account a co-teacher made',
            's1',
            { madeBy: 't2', usernameOnly: true },
        ],
        [
            'an account with a mailbox',
            's1',
            { madeBy: 't1', usernameOnly: false },
        ],
        ['a student who has left the class', 's9', theirs],
        ['something that is not an account id', 7, theirs],
    ])('refuses %s', (_, student, account) => {
        expect(passwordResetRefusal(classy, 't1', true, student, account)).toBe(
            'not-yours',
        );
    });

    test('refuses a missing class', () => {
        expect(passwordResetRefusal(undefined, 't1', true, 's1', theirs)).toBe(
            'failed',
        );
    });
});
