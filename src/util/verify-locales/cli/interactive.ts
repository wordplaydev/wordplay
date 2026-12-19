/**
 * `npm run l10n` in a terminal: the status, then a menu of what to do about
 * it. Every choice ends by printing the command it ran, so the menu teaches
 * the scriptable commands rather than replacing them.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
    cancel,
    confirm,
    intro,
    isCancel,
    multiselect,
    note,
    outro,
    select,
    spinner,
    text,
} from '@clack/prompts';
import {
    CATEGORY_DESCRIPTIONS,
    CONTENT_CATEGORIES,
    type ContentCategory,
} from '#util/verify-locales/contentCategories.ts';
import type Log from '#util/verify-locales/Log.ts';
import { Checks, isCheckId } from '#util/verify-locales/checks.ts';
import {
    getStatus,
    toTranslate,
    totalCounts,
    type LocaleStatus,
    type Status,
} from '#util/verify-locales/cli/status.ts';
import { nextSteps, statusLines } from '#util/verify-locales/cli/statusView.ts';
import { runScript, Scripts } from '#util/verify-locales/cli/run.ts';
import {
    translate,
    type TranslateRequest,
} from '#util/verify-locales/cli/translate.ts';
import { explainLines } from '#util/verify-locales/cli/explain.ts';
import { hookPreviewLines } from '#util/verify-locales/cli/hook.ts';
import { overviewHelp } from '#util/verify-locales/cli/commands.ts';

/** Thrown by `ask` when someone presses Escape or Control+C, so a flow can
 *  unwind from any depth to "nothing was done". */
class Cancelled extends Error {}

/** Whether a prompt was answered rather than cancelled. */
function isAnswer<T>(answer: T): answer is Exclude<T, symbol> {
    return !isCancel(answer) && typeof answer !== 'symbol';
}

function ask<T>(answer: T): Exclude<T, symbol> {
    if (!isAnswer(answer)) throw new Cancelled();
    return answer;
}

/** A locale's row as an option hint. */
function hintFor(status: LocaleStatus): string {
    const work = toTranslate(totalCounts(status));
    return [
        work > 0 ? `${work} to translate` : undefined,
        status.drift > 0 ? `${status.drift} behind this branch` : undefined,
        status.touched ? 'changed on this branch' : undefined,
    ]
        .filter((part) => part !== undefined)
        .join(', ');
}

/** A reworded string's id as a `+locale` prefix: the pair, never an index
 *  into it, since a markup document is translated whole or by paragraph. */
export function prefixFor(id: string): string {
    return id
        .split('.')
        .filter((segment) => segment !== '')
        .reduceRight<string[]>(
            (kept, segment) =>
                kept.length === 0 && /^\d+$/.test(segment)
                    ? kept
                    : [segment, ...kept],
            [],
        )
        .join('.');
}

/** The flags that narrow a run to what this branch reworded. */
export function branchFlags(status: Status): string[] {
    const flags = new Set<string>();
    for (const change of status.branch.reworded) {
        if (change.file.endsWith('-tutorial.json')) flags.add('+tutorial');
        else if (change.file.includes('tutorial')) flags.add('+quick');
        else flags.add(`+locale:${prefixFor(change.id)}`);
    }
    return [...flags];
}

async function chooseLocales(status: Status): Promise<string[]> {
    const withWork = status.locales.filter(
        (l) => toTranslate(totalCounts(l)) > 0 || l.drift > 0,
    );
    const touched = status.locales.filter((l) => l.touched);
    const which = ask(
        await select({
            message: 'Which locales?',
            options: [
                ...(withWork.length > 0
                    ? [
                          {
                              value: 'work',
                              label: `The ${withWork.length} with something to translate`,
                              hint: withWork.map((l) => l.locale).join(' '),
                          },
                      ]
                    : []),
                ...(touched.length > 0
                    ? [
                          {
                              value: 'touched',
                              label: `The ${touched.length} this branch changed`,
                              hint: touched.map((l) => l.locale).join(' '),
                          },
                      ]
                    : []),
                { value: 'choose', label: 'Let me choose' },
                { value: 'all', label: `All ${status.locales.length}` },
            ],
        }),
    );
    if (which === 'work') return withWork.map((l) => l.locale);
    if (which === 'touched') return touched.map((l) => l.locale);
    if (which === 'all') return [];
    return ask(
        await multiselect({
            message: 'Choose locales (space to select, enter to finish)',
            options: status.locales.map((l) => {
                const hint = hintFor(l);
                return hint === ''
                    ? { value: l.locale, label: l.locale }
                    : { value: l.locale, label: l.locale, hint };
            }),
            initialValues: withWork.map((l) => l.locale),
            required: true,
        }),
    );
}

/** The ids a specifier can name, where they can be listed. */
function itemsOf(category: ContentCategory): string[] | undefined {
    const list = (dir: string, extension: string) =>
        fs.existsSync(dir)
            ? fs
                  .readdirSync(dir)
                  .filter((file) => file.endsWith(extension))
                  .map((file) => file.slice(0, file.length - extension.length))
                  .sort()
            : [];
    switch (category) {
        case 'howto':
            return list(path.join('static', 'locales', 'en-US', 'how'), '.txt');
        case 'example':
            return list(path.join('static', 'examples'), '.wp');
        case 'kit':
            return list(path.join('src', 'db', 'kits', 'sources'), '');
        default:
            return undefined;
    }
}

async function chooseItem(): Promise<string[]> {
    const category = ask(
        await select({
            message: 'What kind of content?',
            options: CONTENT_CATEGORIES.filter(
                (c) => CATEGORY_DESCRIPTIONS[c].specifier !== undefined,
            ).map((c) => ({
                value: c,
                label: c,
                hint: CATEGORY_DESCRIPTIONS[c].summary,
            })),
        }),
    );
    const { specifier, example } = CATEGORY_DESCRIPTIONS[category];
    const items = itemsOf(category);
    const value =
        items !== undefined && items.length > 0
            ? ask(
                  await select({
                      message: `Which ${category}?`,
                      options: items.map((item) => ({
                          value: item,
                          label: item,
                      })),
                      maxItems: 12,
                  }),
              )
            : ask(
                  await text({
                      message: `Which ${category}? (${specifier ?? 'a name'})`,
                      placeholder: example?.replace(`+${category}:`, '') ?? '',
                      validate: (input) =>
                          input === undefined || input.trim() === ''
                              ? 'Type one, or press Escape to go back.'
                              : undefined,
                  }),
              ).trim();
    return [`+${category}:${value}`];
}

async function chooseScope(
    status: Status,
): Promise<{ flags: string[]; fixFirst: boolean }> {
    const branch = branchFlags(status);
    const scope = ask(
        await select({
            message: 'What content?',
            options: [
                {
                    value: 'all',
                    label: 'Everything unwritten or revised',
                },
                ...(branch.length > 0
                    ? [
                          {
                              value: 'branch',
                              label: `Only the ${status.branch.reworded.length} string(s) this branch reworded`,
                              hint: 'queues them for free first',
                          },
                      ]
                    : []),
                { value: 'categories', label: 'Some kinds of content…' },
                {
                    value: 'item',
                    label: 'One item: a how-to, an example, a lesson…',
                },
            ],
        }),
    );
    if (scope === 'branch') return { flags: branch, fixFirst: true };
    if (scope === 'item') return { flags: await chooseItem(), fixFirst: false };
    if (scope === 'categories') {
        const chosen = ask(
            await multiselect({
                message: 'Which kinds?',
                options: CONTENT_CATEGORIES.map((c) => ({
                    value: c,
                    label: c,
                    hint: CATEGORY_DESCRIPTIONS[c].summary,
                })),
                required: true,
            }),
        );
        return { flags: chosen.map((c) => `+${c}`), fixFirst: false };
    }
    return { flags: [], fixFirst: false };
}

async function translateFlow(log: Log, status: Status): Promise<number> {
    const locales = await chooseLocales(status);
    const { flags, fixFirst } = await chooseScope(status);
    const override = ask(
        await confirm({
            message:
                'Also redo strings that are already machine translated ($~)?',
            initialValue: false,
        }),
    );
    const request: TranslateRequest = {
        locales,
        flags,
        override,
        jobs: undefined,
    };
    if (fixFirst) {
        // A reworded string is queued ($!) by `fix`; until then a translation
        // run sees nothing to do.
        log.print(
            'pending',
            `Queueing the reworded strings: npm run l10n -- fix ${locales.join(' ')}`,
        );
        const code = await runScript(Scripts.start, [
            'fix',
            ...locales,
            ...flags,
        ]);
        if (code !== 0) return code;
    }
    return translate(log, request, { dryRun: false, yes: false });
}

async function explainFlow(): Promise<void> {
    const id = ask(
        await select({
            message: 'Which check?',
            options: Object.entries(Checks).map(([value, info]) => ({
                value,
                label: info.title,
                hint: value,
            })),
            maxItems: 12,
        }),
    );
    if (isCheckId(id)) note(explainLines(id).join('\n'), Checks[id].title);
}

const print = (lines: string[]) =>
    process.stdout.write(lines.join('\n') + '\n');

/** The interactive session. Resolves with the exit code of whatever it ran. */
export async function interactive(log: Log): Promise<number> {
    intro('Wordplay localization');
    const reading = spinner();
    reading.start('Reading every locale and this branch');
    const status = getStatus();
    if (typeof status === 'string') {
        reading.stop('Could not read the locales.');
        log.bad(status);
        return 1;
    }
    reading.stop('Read every locale.');
    print(
        statusLines(status).filter((line) => !nextSteps(status).includes(line)),
    );

    try {
        for (;;) {
            const drift = status.locales.reduce((sum, l) => sum + l.drift, 0);
            const work = status.locales.filter(
                (l) => toTranslate(totalCounts(l)) > 0,
            ).length;
            const choice = ask(
                await select({
                    message: 'What next?',
                    options: [
                        {
                            value: 'fix',
                            label: 'Repair what can be repaired, for free',
                            hint:
                                drift > 0
                                    ? `queues ${drift} behind this branch`
                                    : 'npm run l10n -- fix',
                        },
                        {
                            value: 'translate',
                            label: 'Translate…',
                            hint:
                                work > 0
                                    ? `${work} locale(s) have work; shows the cost first`
                                    : 'shows the cost first',
                        },
                        {
                            value: 'check',
                            label: 'Check every locale, changing nothing',
                        },
                        {
                            value: 'artifacts',
                            label: 'Check the generated files (about 25s)',
                        },
                        {
                            value: 'hook',
                            label: 'What will the pre-commit hook do?',
                        },
                        { value: 'explain', label: 'Explain a check' },
                        { value: 'help', label: 'Show every command' },
                        { value: 'quit', label: 'Quit' },
                    ],
                }),
            );
            switch (choice) {
                case 'fix':
                    outro('Running: npm run l10n -- fix');
                    return runScript(Scripts.start, ['fix']);
                case 'check':
                    outro('Running: npm run l10n -- check');
                    return runScript(Scripts.start, ['verify']);
                case 'translate':
                    return await translateFlow(log, status);
                case 'artifacts':
                    outro('Running: npm run l10n -- status --artifacts');
                    return runScript(Scripts.l10n, ['status', '--artifacts']);
                case 'hook':
                    note(hookPreviewLines().join('\n'), 'Pre-commit hook');
                    break;
                case 'explain':
                    await explainFlow();
                    break;
                case 'help':
                    note(overviewHelp().join('\n'), 'Commands');
                    break;
                default:
                    outro('Nothing changed.');
                    return 0;
            }
        }
    } catch (error) {
        if (error instanceof Cancelled) {
            cancel('Nothing was done.');
            return 0;
        }
        throw error;
    }
}
