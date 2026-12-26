import { expect, test } from 'vitest';
import {
    chunked,
    nextCursor,
    projectOf,
    SettledMs,
    settledByProject,
    type SweptUpdate,
} from './updateSweep';

const now = 1_800_000_000_000;
const old = now - SettledMs - 1;

function update(project: string, id: string, sentAt?: number): SweptUpdate {
    return { path: `projects/${project}/updates/${id}`, sentAt };
}

test('only an update under a project is a project update', () => {
    expect(projectOf('projects/p1/updates/u1')).toBe('p1');
    expect(projectOf('kits/k1/updates/u1')).toBeUndefined();
    expect(projectOf('projects/p1/presence/u1')).toBeUndefined();
    expect(projectOf('projects/p1/updates/u1/more/x')).toBeUndefined();
});

test('a page is grouped by project, in the order it was read', () => {
    const groups = settledByProject(
        [update('a', '1', old), update('a', '2', old), update('b', '1', old)],
        now,
    );
    expect([...groups.keys()]).toEqual(['a', 'b']);
    expect(groups.get('a')).toEqual([
        'projects/a/updates/1',
        'projects/a/updates/2',
    ]);
});

test('a project someone may still be editing is left whole', () => {
    const groups = settledByProject(
        [
            update('live', '1', old),
            update('live', '2', now - 1_000),
            update('quiet', '1', old),
        ],
        now,
    );
    expect([...groups.keys()]).toEqual(['quiet']);
});

test('an update with no time on it counts as old', () => {
    expect(settledByProject([update('a', '1')], now).has('a')).toBe(true);
});

test('the walk resumes after a full page and starts over after a short one', () => {
    const page = [update('a', '1', old), update('a', '2', old)];
    expect(nextCursor(page, 2)).toBe('projects/a/updates/2');
    expect(nextCursor(page, 3)).toBeNull();
    expect(nextCursor([], 2)).toBeNull();
});

test('every update is walked exactly once across pages', () => {
    // The cursor contract, end to end: a backlog larger than a page is
    // finished by following the cursor, with nothing skipped or repeated.
    const all = Array.from({ length: 23 }, (_, index) =>
        update(
            `p${Math.floor(index / 4)}`,
            String(index).padStart(2, '0'),
            old,
        ),
    ).sort((a, b) => a.path.localeCompare(b.path));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
        const after = cursor;
        const page = all
            .filter((entry) => after === null || entry.path > after)
            .slice(0, 5);
        for (const paths of settledByProject(page, now).values())
            seen.push(...paths);
        cursor = nextCursor(page, 5);
        pages++;
    } while (cursor !== null && pages < 100);
    expect(seen.sort()).toEqual(all.map((entry) => entry.path));
    expect(pages).toBe(5);
});

test('a long log is split under the write limit', () => {
    expect(chunked([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunked([], 2)).toEqual([]);
    expect(chunked([1, 2], 0)).toEqual([[1], [2]]);
});
