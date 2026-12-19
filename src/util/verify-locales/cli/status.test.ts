import { expect, test } from 'vitest';
import {
    countStatus,
    NoCounts,
    type LocaleStatus,
    type Status,
} from '#util/verify-locales/cli/status.ts';
import { nextSteps, statusLines } from '#util/verify-locales/cli/statusView.ts';

test('each string counts once, under its highest-priority marker', () => {
    expect(
        countStatus([
            'written by hand',
            '$?English',
            '$!revised',
            '$~machine',
            // A markup document's status is its first element's, but any
            // element still marks it: `docStatus` ranks the same way.
            ['$~first paragraph', '$?second paragraph'],
        ]),
    ).toEqual({ strings: 5, unwritten: 2, revised: 1, machine: 1 });
});

function locale(fields: Partial<LocaleStatus> = {}): LocaleStatus {
    return {
        locale: 'xx-XX',
        strings: NoCounts,
        tutorial: { quick: NoCounts, complete: NoCounts },
        drift: 0,
        touched: false,
        assemblyStale: false,
        ...fields,
    };
}

function status(locales: LocaleStatus[]): Status {
    return {
        branch: {
            branch: 'topic',
            base: 'abcdef0123456789',
            reworded: [],
            changed: [],
            staged: [],
        },
        englishAssemblyStale: false,
        locales,
    };
}

test('a current tree says there is nothing to do', () => {
    expect(nextSteps(status([locale()])).join('\n')).toMatch(/Nothing to do/);
});

test('steps come cheapest first: assemble, then fix, then translate', () => {
    const steps = nextSteps(
        status([
            locale({
                drift: 2,
                assemblyStale: true,
                strings: { ...NoCounts, strings: 3, unwritten: 3 },
            }),
        ]),
    ).join('\n');
    const order = [
        'locales-assemble',
        'l10n -- fix',
        'translate --dry-run',
    ].map((step) => steps.indexOf(step));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
});

test('the table marks locales the branch touched', () => {
    const lines = statusLines(
        status([locale({ locale: 'ja-JP', touched: true })]),
    );
    expect(lines.some((line) => line.startsWith('ja-JP *'))).toBe(true);
    expect(lines).toContain('* changed on this branch');
});
