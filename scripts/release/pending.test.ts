import { describe, expect, test } from 'vitest';
import { pendingMerges, type DevCommit } from './pending';

const main = new Set(['release']);
const isInMain = (hash: string) => main.has(hash);

const backMerge: DevCommit = {
    date: '2026-12-13T23:00:00Z',
    parents: ['dev', 'release'],
};
const feature: DevCommit = {
    date: '2026-12-13T22:00:00Z',
    parents: ['dev', 'feature'],
};
const direct: DevCommit = { date: '2026-12-13T21:00:00Z', parents: ['dev'] };

describe('pendingMerges', () => {
    test('a merge back from main alone leaves nothing waiting', () => {
        expect(pendingMerges([backMerge], isInMain)).toEqual([]);
    });

    test('counts the work beside a merge back from main', () => {
        expect(pendingMerges([backMerge, feature], isInMain)).toEqual([
            feature,
        ]);
    });

    test('counts a commit pushed straight to dev', () => {
        expect(pendingMerges([direct], isInMain)).toEqual([direct]);
    });
});
