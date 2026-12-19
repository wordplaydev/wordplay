import { expect, test } from 'vitest';
import { eventLine, parseEventLine } from '#util/verify-locales/events.ts';
import { collectingLog } from '#util/verify-locales/Log.ts';

test('an event survives the line it is printed as', () => {
    const event = {
        type: 'progress' as const,
        locale: 'ja-JP',
        done: 3,
        total: 9,
    };
    expect(parseEventLine(eventLine(event))).toEqual(event);
});

test('ordinary and torn lines are not events', () => {
    expect(parseEventLine('✓ Saved progress')).toBeUndefined();
    expect(parseEventLine('[l10n-event] {"type":"progress",')).toBeUndefined();
    expect(parseEventLine('[l10n-event] {"type":"nonsense"}')).toBeUndefined();
});

test('a log records findings under the check it reports for', () => {
    const { log } = collectingLog();
    log.setLocale('ja-JP');
    const checked = log.scope('Locale file').check('link-targets');
    checked
        .bad('Two links are broken.')
        .bad('detail, not a finding of its own');
    log.warning('untagged');
    expect(log.findings).toEqual([
        {
            type: 'finding',
            check: 'link-targets',
            severity: 'bad',
            locale: 'ja-JP',
            message: 'Two links are broken.',
        },
        {
            type: 'finding',
            check: 'other',
            severity: 'warning',
            locale: 'ja-JP',
            message: 'untagged',
        },
    ]);
    // Both still count as errors, which is what the exit code reads.
    expect(log.errorCount).toBe(2);
});

test('events go to the sink only when asked for', () => {
    const quiet = collectingLog();
    quiet.log.phase('glossary terms', 4);
    expect(quiet.lines).toEqual([]);

    const events: unknown[] = [];
    const { log } = collectingLog(false, { events: (e) => events.push(e) });
    log.setLocale('ja-JP');
    log.progress(1, 4);
    expect(events).toEqual([
        { type: 'locale', locale: 'ja-JP' },
        { type: 'progress', locale: 'ja-JP', done: 1, total: 4 },
    ]);
});

test('print styles a line without reporting it', () => {
    const { log, lines } = collectingLog();
    log.print('bad', 'a summary line');
    expect(lines).toEqual(['✗ a summary line']);
    expect(log.errorCount).toBe(0);
    expect(log.findings).toEqual([]);
});
