import { describe, expect, test } from 'vitest';
import {
    getRelease,
    getUnreleased,
    isNewer,
    inferBump,
    nextVersion,
    rebaseUnreleased,
    stampChangelog,
    withVersion,
} from './changelog';

const Title = ['# Change Log', '', 'Notes for teachers and youth.', ''];

const pending = [
    ...Title,
    '## Unreleased',
    '',
    '### Fixed',
    '',
    '- 🐛 A fix.',
    '',
    '## 0.44.1 - 2026-12-12',
    '',
    '### Fixed',
    '',
    '- 🐛 An old fix.',
    '',
].join('\n');

describe('getUnreleased', () => {
    test('lists the waiting entries', () => {
        expect(getUnreleased(pending)).toEqual({
            entries: ['- 🐛 A fix.'],
            added: false,
        });
    });

    test('is undefined when the section is empty or missing', () => {
        expect(
            getUnreleased(stampChangelog(pending, '0.44.2', '2026-12-13')),
        ).toBeUndefined();
        expect(getUnreleased(Title.join('\n'))).toBeUndefined();
    });
});

describe('versions', () => {
    test('an addition is minor, anything else a patch', () => {
        expect(inferBump({ entries: [], added: true })).toBe('minor');
        expect(inferBump({ entries: [], added: false })).toBe('patch');
    });

    test('each bump resets what is below it', () => {
        expect(nextVersion('0.44.1', 'patch')).toBe('0.44.2');
        expect(nextVersion('0.44.1', 'minor')).toBe('0.45.0');
        expect(nextVersion('0.44.1', 'major')).toBe('1.0.0');
    });

    test('package files change only their own version lines', () => {
        const lock = [
            '{',
            '    "version": "0.44.1",',
            '    "packages": {',
            '        "": {',
            '            "version": "0.44.1",',
            '        },',
            '        "node_modules/x": {',
            '            "version": "0.44.1"',
            '        }',
            '    }',
            '}',
        ].join('\n');
        const result = withVersion(lock, '0.44.1', '0.45.0', 'lockfile');
        expect(result.match(/0\.45\.0/g)).toHaveLength(2);
        expect(result).toContain(
            '"node_modules/x": {\n            "version": "0.44.1"',
        );
        expect(() =>
            withVersion('{}', '0.44.1', '0.45.0', 'package'),
        ).toThrow();
    });
});

describe('stampChangelog', () => {
    test('dates the entries and leaves an empty section above them', () => {
        expect(stampChangelog(pending, '0.44.2', '2026-12-13')).toBe(
            [
                ...Title,
                '## Unreleased',
                '',
                '## 0.44.2 - 2026-12-13',
                '',
                '### Fixed',
                '',
                '- 🐛 A fix.',
                '',
                '## 0.44.1 - 2026-12-12',
                '',
                '### Fixed',
                '',
                '- 🐛 An old fix.',
                '',
            ].join('\n'),
        );
    });

    test('refuses a release with nothing in it', () => {
        expect(() =>
            stampChangelog(
                stampChangelog(pending, '0.44.2', '2026-12-13'),
                '0.44.3',
                '2026-12-14',
            ),
        ).toThrow();
    });
});

describe('rebaseUnreleased', () => {
    const released = stampChangelog(pending, '0.44.2', '2026-12-13');

    test('keeps what dev gained during the release, and only that', () => {
        // dev, after the release was cut: one new entry in an existing
        // subsection, one in a new one.
        const dev = pending
            .replace('- 🐛 A fix.', '- 🐛 A fix.\n- 🐛 A later fix.')
            .replace(
                '## Unreleased\n',
                '## Unreleased\n\n### Added\n\n- 🎨 A later feature.\n',
            );
        expect(rebaseUnreleased(released, dev)).toBe(
            [
                ...Title,
                '## Unreleased',
                '',
                '### Added',
                '',
                '- 🎨 A later feature.',
                '',
                '### Fixed',
                '',
                '- 🐛 A later fix.',
                '',
                '## 0.44.2 - 2026-12-13',
                '',
                '### Fixed',
                '',
                '- 🐛 A fix.',
                '',
                '## 0.44.1 - 2026-12-12',
                '',
                '### Fixed',
                '',
                '- 🐛 An old fix.',
                '',
            ].join('\n'),
        );
    });

    test('is the release itself when dev gained nothing', () => {
        expect(rebaseUnreleased(released, pending)).toBe(released);
    });

    test('keeps an entry that only repeats an older release', () => {
        const dev = pending.replace(
            '- 🐛 A fix.',
            '- 🐛 A fix.\n- 🐛 An old fix.',
        );
        expect(getUnreleased(rebaseUnreleased(released, dev))?.entries).toEqual(
            ['- 🐛 An old fix.'],
        );
    });
});

describe('getRelease', () => {
    test("gives one version's entries without its heading", () => {
        expect(getRelease(pending, '0.44.1')).toBe(
            '### Fixed\n\n- 🐛 An old fix.',
        );
    });

    test('is undefined for a version with no section', () => {
        expect(getRelease(pending, '0.44.9')).toBeUndefined();
    });

    test('stops at the next release', () => {
        const stamped = stampChangelog(pending, '0.44.2', '2026-12-13');
        expect(getRelease(stamped, '0.44.2')).toBe('### Fixed\n\n- 🐛 A fix.');
    });
});

describe('isNewer', () => {
    test('compares each part as a number', () => {
        expect(isNewer('0.44.10', '0.44.9')).toBe(true);
        expect(isNewer('0.45.0', '0.44.3')).toBe(true);
    });

    test('is false for the same or an older version', () => {
        expect(isNewer('0.44.3', '0.44.3')).toBe(false);
        expect(isNewer('0.44.2', '0.44.3')).toBe(false);
    });
});
