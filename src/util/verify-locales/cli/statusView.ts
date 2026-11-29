import type { ArtifactCheck } from '#util/verify-locales/cli/artifacts.ts';
import { hookLines, planHook } from '#util/verify-locales/cli/hook.ts';
import {
    toTranslate,
    totalCounts,
    type Status,
} from '#util/verify-locales/cli/status.ts';

/** Group digits so a column of 812s and 14s reads at a glance. */
const number = (n: number) => (n === 0 ? '·' : n.toLocaleString('en-US'));

/** Render a status as a table, plain text, with what to do next. Pure, so the
 *  layout is tested rather than eyeballed. */
export function statusLines(status: Status): string[] {
    const { branch, locales } = status;
    const lines: string[] = [];

    lines.push(
        branch.base === undefined
            ? `Branch ${branch.branch ?? '(unknown)'} — no main branch to compare against, so nothing is known about what it changed.`
            : `Branch ${branch.branch ?? '(detached)'}, compared with the commit it branched from (${branch.base.slice(0, 8)}).`,
    );
    if (branch.reworded.length > 0) {
        lines.push(
            `  ${branch.reworded.length} en-US string(s) reworded on this branch; translations of them are now behind:`,
        );
        for (const change of branch.reworded.slice(0, 5))
            lines.push(`    ${change.file} ${change.id}`);
        if (branch.reworded.length > 5)
            lines.push(`    …and ${branch.reworded.length - 5} more`);
    } else if (branch.base !== undefined)
        lines.push('  No en-US strings reworded on this branch.');
    const touched = locales.filter((locale) => locale.touched);
    if (touched.length > 0)
        lines.push(
            `  Locale files changed: ${touched.map((locale) => locale.locale).join(', ')}`,
        );
    lines.push('');

    const header = [
        'locale',
        'unwritten $?',
        'revised $!',
        'machine $~',
        'drift',
        'tutorials $?/$!',
    ];
    const rows = locales.map((locale) => {
        const tutorials = [locale.tutorial.complete, locale.tutorial.quick]
            .map(toTranslate)
            .reduce((a, b) => a + b, 0);
        return [
            locale.locale + (locale.touched ? ' *' : ''),
            number(locale.strings.unwritten),
            number(locale.strings.revised),
            number(locale.strings.machine),
            number(locale.drift),
            number(tutorials),
        ];
    });
    const widths = header.map((cell, column) =>
        Math.max(cell.length, ...rows.map((row) => (row[column] ?? '').length)),
    );
    const format = (row: string[]) =>
        row
            .map((cell, column) =>
                column === 0
                    ? cell.padEnd(widths[column] ?? 0)
                    : cell.padStart(widths[column] ?? 0),
            )
            .join('  ')
            .trimEnd();
    lines.push(format(header));
    for (const row of rows) lines.push(format(row));
    if (touched.length > 0) lines.push('* changed on this branch');
    lines.push('');

    const hook = planHook(status.branch.staged);
    if (hook.corpus.length > 0 || hook.english.length > 0)
        lines.push(
            'Pre-commit:',
            ...hookLines(hook).map((line) => `  ${line}`),
            '',
        );

    lines.push(...nextSteps(status));
    return lines;
}

/** What to run, from what the status shows, cheapest first. */
export function nextSteps(status: Status): string[] {
    const steps: string[] = [];
    const unassembled = [
        ...(status.englishAssemblyStale ? ['en-US'] : []),
        ...status.locales
            .filter((locale) => locale.assemblyStale)
            .map((locale) => locale.locale),
    ];
    if (unassembled.length > 0)
        steps.push(
            `The assembled file of ${unassembled.join(', ')} is older than its sections, so every tool is reading old text. "npm run locales-assemble" rebuilds it (run "npm run create-schemas" first if you changed src/locale/*.ts).`,
        );
    const drift = status.locales.reduce((sum, l) => sum + l.drift, 0);
    if (drift > 0)
        steps.push(
            `${drift} translation(s) are behind this branch's English and not yet queued. "npm run l10n -- fix" queues them, for free.`,
        );
    const work = status.locales.filter(
        (locale) => toTranslate(totalCounts(locale)) > 0,
    );
    if (work.length > 0)
        steps.push(
            `${work.length} locale(s) have unwritten or revised strings. "npm run l10n -- translate --dry-run" shows what translating them would cost.`,
        );
    if (steps.length === 0)
        steps.push('Nothing to do. Every locale is current.');
    return ['Next:', ...steps.map((step) => `  ${step}`)];
}

/** The generated-file check, when it was asked for. */
export function artifactLines(checks: ArtifactCheck[] | undefined): string[] {
    if (checks === undefined) return [];
    const stale = checks.filter((check) => check.stale);
    return [
        '',
        stale.length === 0
            ? 'Generated files: all current.'
            : `Generated files out of date: ${stale.map((check) => check.name).join(', ')}. "npm run l10n -- fix" regenerates them; commit the result.`,
        ...stale.flatMap((check) => check.problems.map((line) => `  ${line}`)),
    ];
}
