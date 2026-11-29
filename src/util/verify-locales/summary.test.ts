import { expect, test } from 'vitest';
import type { FindingEvent } from '#util/verify-locales/events.ts';
import {
    groupFindings,
    nextCommand,
    summaryLines,
} from '#util/verify-locales/summary.ts';

const finding = (fields: Partial<FindingEvent>): FindingEvent => ({
    type: 'finding',
    check: 'other',
    severity: 'bad',
    message: 'something',
    ...fields,
});

test('groups by check, problems before warnings, largest first', () => {
    const groups = groupFindings([
        finding({ check: 'machine-translated', severity: 'warning' }),
        finding({ check: 'link-targets', locale: 'ja-JP' }),
        finding({ check: 'unwritten', locale: 'ja-JP' }),
        finding({ check: 'unwritten', locale: 'es-MX' }),
    ]);
    expect(groups.map((group) => group.check)).toEqual([
        'unwritten',
        'link-targets',
        'machine-translated',
    ]);
    expect(groups[0]?.locales).toEqual(['ja-JP', 'es-MX']);
});

test('suggests the free repair before a paid one', () => {
    const groups = groupFindings([
        finding({ check: 'unwritten' }),
        finding({ check: 'link-targets' }),
    ]);
    expect(nextCommand(groups)).toBe('npm run l10n -- fix');
});

test('suggests translating when nothing is free to fix', () => {
    expect(
        nextCommand(groupFindings([finding({ check: 'unwritten' })])),
    ).toMatch(/translate/);
});

test('a warning alone suggests nothing to run', () => {
    expect(
        nextCommand(
            groupFindings([
                finding({ check: 'machine-translated', severity: 'warning' }),
            ]),
        ),
    ).toBeUndefined();
});

test('a fix run does not suggest the fix it just ran', () => {
    const text = summaryLines([finding({ check: 'link-targets' })], {
        locales: 1,
        fixing: true,
    })
        .map((line) => line.text)
        .join('\n');
    expect(text).not.toMatch(/Next: npm run l10n -- fix/);
});

test('nothing found says so', () => {
    expect(summaryLines([], { locales: 3, fixing: false })).toEqual([
        { kind: 'good', depth: 0, text: 'No problems in 3 locales.' },
    ]);
});
