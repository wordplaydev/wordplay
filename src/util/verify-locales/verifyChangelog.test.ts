import { MachineTranslated, Unwritten } from '#locale/Annotations.ts';
import type { UpdatesBundle } from '#locale/UpdatesBundle.ts';
import { describe, expect, test } from 'vitest';
import { changelogNeedsTranslation, changelogScope } from './verifyChangelog';

describe('changelogScope', () => {
    const release = (version: string, ids: string[]) => ({
        version,
        date: '2026-12-03',
        summary: null,
        changes: {
            added: [],
            changed: [],
            fixed: ids.map((id) => ({
                id,
                markup: `entry ${id}`,
                emoji: null,
            })),
            removed: [],
        },
        summaries: { added: null, changed: null, fixed: null, removed: null },
    });
    const bundle: UpdatesBundle = {
        format: 1,
        updates: [release('0.2.0', ['a', 'b']), release('0.1.0', ['c'])],
    };
    const ids = (versions: string[] | undefined) =>
        changelogScope(bundle, versions).texts.map(([id]) => id);

    test('a named release is all a pass acts on', () => {
        // The estimate once ignored the name and priced every release.
        expect(ids(['0.2.0'])).toEqual(['a', 'b']);
        expect([...changelogScope(bundle, ['0.2.0']).named]).toEqual([
            'a',
            'b',
        ]);
    });

    test('naming a release that does not exist acts on nothing', () => {
        // It used to fall back to every release, so a typo bought the backlog.
        expect(ids(['0.9.9'])).toEqual([]);
    });

    test('naming nothing acts on every dated release', () => {
        expect(ids(undefined)).toEqual(['a', 'b', 'c']);
        expect(ids([])).toEqual(['a', 'b', 'c']);
    });
});

describe('changelogNeedsTranslation', () => {
    const translated = `${MachineTranslated}Agregamos una sección.`;

    test('buys an entry nothing has been bought for', () => {
        expect(changelogNeedsTranslation(undefined, false, false)).toBe(true);
        // Naming a release doesn't change that, and neither does override.
        expect(changelogNeedsTranslation(undefined, true, true)).toBe(true);
    });

    test('never buys the same entry twice', () => {
        // The whole economy of this pipeline: an ordinary run over a corpus
        // that is already translated sends nothing and costs nothing.
        expect(changelogNeedsTranslation(translated, false, false)).toBe(false);
        expect(changelogNeedsTranslation(translated, false, true)).toBe(false);
    });

    test('override redoes a machine translation', () => {
        expect(changelogNeedsTranslation(translated, true, false)).toBe(true);
    });

    test('override leaves a hand-written translation alone', () => {
        // A translation with no `$~` was written or repaired by a person, and
        // re-translating it would throw that work away.
        expect(
            changelogNeedsTranslation('Agregamos una sección.', true, false),
        ).toBe(false);
    });

    test('naming a release under override redoes it whatever its status', () => {
        // The `+changelog:<version>` escape hatch, for a translation that came
        // back damaged in a way no validator caught. Naming it has already
        // answered "which of these do I redo?".
        expect(
            changelogNeedsTranslation('Agregamos una sección.', true, true),
        ).toBe(true);
    });

    test('naming a release without override buys nothing already bought', () => {
        // `+changelog:0.35.0` on a plain translate run is a scope, not a redo.
        expect(changelogNeedsTranslation(translated, false, true)).toBe(false);
    });

    test('an unwritten marker is not a translation', () => {
        // Nothing writes this today, but if a fallback ever did, `override`
        // must be able to reach it.
        expect(
            changelogNeedsTranslation(`${Unwritten}We added…`, true, false),
        ).toBe(false);
    });
});
