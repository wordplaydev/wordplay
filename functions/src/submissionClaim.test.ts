import { describe, expect, test } from 'vitest';
import {
    decideClaim,
    DoneWindowMS,
    PendingWindowMS,
    readClaim,
    submissionKey,
} from './submissionClaim.js';

describe('submissionKey', () => {
    const edits = { 'ui.a': 'one', 'ui.b': ['x', 'y'] };

    test('the order edits are listed in does not change the key', () => {
        expect(submissionKey('u', 'es-MX', edits)).toBe(
            submissionKey('u', 'es-MX', { 'ui.b': ['x', 'y'], 'ui.a': 'one' }),
        );
    });

    test('a different person, locale, or edit is a different submission', () => {
        const key = submissionKey('u', 'es-MX', edits);
        expect(submissionKey('v', 'es-MX', edits)).not.toBe(key);
        expect(submissionKey('u', 'fr-FR', edits)).not.toBe(key);
        expect(
            submissionKey('u', 'es-MX', { ...edits, 'ui.a': 'uno' }),
        ).not.toBe(key);
        // A list's order is its content, unlike an object's keys.
        expect(
            submissionKey('u', 'es-MX', { ...edits, 'ui.b': ['y', 'x'] }),
        ).not.toBe(key);
    });
});

test('different approvals are different submissions', () => {
    const one = submissionKey('u', 'es-MX', {}, { 'ui.a': 'uno' });
    expect(submissionKey('u', 'es-MX', {}, { 'ui.b': 'dos' })).not.toBe(one);
    expect(submissionKey('u', 'es-MX', { 'ui.a': 'uno' }, {})).not.toBe(one);
});

describe('decideClaim', () => {
    const now = 10 * DoneWindowMS;

    test('nothing claimed yet is claimed', () => {
        expect(decideClaim(undefined, now)).toEqual({ kind: 'claim' });
    });

    test('a recent finished submission answers with its pull request', () => {
        expect(
            decideClaim({ at: now - 1000, prUrl: 'https://pr' }, now),
        ).toEqual({ kind: 'done', prUrl: 'https://pr', skipped: [] });
    });

    test('a submission still in flight refuses another', () => {
        expect(decideClaim({ at: now - 1000 }, now)).toEqual({
            kind: 'pending',
        });
    });

    test('stale claims are taken over', () => {
        expect(decideClaim({ at: now - PendingWindowMS }, now)).toEqual({
            kind: 'claim',
        });
        expect(
            decideClaim({ at: now - DoneWindowMS, prUrl: 'https://pr' }, now),
        ).toEqual({ kind: 'claim' });
    });
});

describe('readClaim', () => {
    test('malformed data counts as no claim', () => {
        expect(readClaim(undefined)).toBeUndefined();
        expect(readClaim({ prUrl: 'https://pr' })).toBeUndefined();
        expect(readClaim({ at: 5, prUrl: 7 })).toEqual({ at: 5 });
        expect(
            readClaim({ at: 5, prUrl: 'https://pr', skipped: ['ui.a'] }),
        ).toEqual({ at: 5, prUrl: 'https://pr', skipped: ['ui.a'] });
        expect(readClaim({ at: 5, prUrl: 'https://pr' })).toEqual({
            at: 5,
            prUrl: 'https://pr',
        });
    });
});
