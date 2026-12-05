/**
 * The end of every run: what was found, grouped by check, each group saying how
 * it is fixed, and one command to run next. Pure over the findings, so the
 * grouping and the choice of next step are tested rather than eyeballed.
 */

import {
    fixCommand,
    getCheck,
    type FixKind,
} from '#util/verify-locales/checks.ts';
import type { FindingEvent } from '#util/verify-locales/events.ts';
import type { LogKind } from '#util/verify-locales/Log.ts';

export type SummaryLine = { kind: LogKind; depth: number; text: string };

export type FindingGroup = {
    check: string;
    severity: 'bad' | 'warning';
    count: number;
    locales: string[];
    examples: FindingEvent[];
};

/** Group findings by check and severity, worst and largest first. */
export function groupFindings(
    findings: readonly FindingEvent[],
): FindingGroup[] {
    const groups = new Map<string, FindingGroup>();
    for (const finding of findings) {
        const key = `${finding.severity} ${finding.check}`;
        const group = groups.get(key) ?? {
            check: finding.check,
            severity: finding.severity,
            count: 0,
            locales: [],
            examples: [],
        };
        group.count++;
        if (
            finding.locale !== undefined &&
            !group.locales.includes(finding.locale)
        )
            group.locales.push(finding.locale);
        if (group.examples.length < 2) group.examples.push(finding);
        groups.set(key, group);
    }
    return [...groups.values()].sort(
        (a, b) =>
            (a.severity === b.severity ? 0 : a.severity === 'bad' ? -1 : 1) ||
            b.count - a.count,
    );
}

/** Cheapest first: a free repair before anything that costs money. */
const FixOrder: FixKind[] = ['free', 'translate', 'person', 'none'];

/** The one command worth running next, if any problem has one. */
export function nextCommand(groups: FindingGroup[]): string | undefined {
    const kinds = new Set(
        groups
            .filter((group) => group.severity === 'bad')
            .map((group) => getCheck(group.check).fix),
    );
    for (const kind of FixOrder)
        if (kinds.has(kind)) {
            const command = fixCommand(kind);
            if (command !== undefined) return command;
        }
    return undefined;
}

const truncate = (text: string, width: number) =>
    text.length <= width ? text : text.slice(0, width - 1) + '…';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function localeList(locales: string[]): string {
    if (locales.length === 0) return '';
    if (locales.length > 4) return ` in ${locales.length} locales`;
    return ` in ${locales.join(', ')}`;
}

/** The summary, as lines to print. `fixing` says the run already repaired what
 *  it could, so a free fix isn't suggested again. */
export function summaryLines(
    findings: readonly FindingEvent[],
    options: { locales: number; fixing: boolean; width?: number },
): SummaryLine[] {
    const width = options.width ?? 100;
    const groups = groupFindings(findings);
    const bad = groups.filter((group) => group.severity === 'bad');
    const warnings = groups.filter((group) => group.severity === 'warning');
    const count = (list: FindingGroup[]) =>
        list.reduce((sum, group) => sum + group.count, 0);

    const lines: SummaryLine[] = [];
    if (groups.length === 0) {
        lines.push({
            kind: 'good',
            depth: 0,
            text: `No problems in ${plural(options.locales, 'locale')}.`,
        });
        return lines;
    }
    lines.push({
        kind: 'header',
        depth: 0,
        text: `Summary: ${plural(count(bad), 'problem')} and ${plural(count(warnings), 'warning')} across ${plural(options.locales, 'locale')}`,
    });
    for (const group of groups) {
        const info = getCheck(group.check);
        lines.push({
            kind: group.severity,
            depth: 1,
            text: `${info.title} (${group.check}): ${group.count}${localeList(group.locales)}`,
        });
        for (const example of group.examples)
            lines.push({
                kind: 'note',
                depth: 2,
                text: truncate(
                    `${example.locale === undefined ? '' : `${example.locale}: `}${example.message}`,
                    width,
                ),
            });
        const command = fixCommand(info.fix);
        const repairedAlready = options.fixing && info.fix === 'free';
        if (group.severity === 'bad' && !repairedAlready)
            lines.push({
                kind: 'note',
                depth: 2,
                text:
                    info.how ??
                    (command === undefined
                        ? 'Needs a person to decide.'
                        : `Fix: ${command}`),
            });
    }
    const next = nextCommand(
        options.fixing
            ? bad.filter((group) => getCheck(group.check).fix !== 'free')
            : bad,
    );
    lines.push({
        kind: 'note',
        depth: 0,
        text: `${next === undefined ? '' : `Next: ${next}. `}Explain a check: npm run l10n -- explain <check>`,
    });
    return lines;
}
