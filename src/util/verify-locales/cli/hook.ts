/**
 * The localization half of the pre-commit hook, and its preview. What the hook
 * does is decided by `planHook`, a pure function of what is staged, so the
 * preview (`l10n hook`) and the hook (`l10n hook --precommit`) can never
 * disagree about it. This module stays light: the hook runs it on commits that
 * stage localization files, and a heavy import graph is seconds on each.
 */

import { execFileSync, spawn } from 'node:child_process';
import { SweepTriggers } from '#util/sweepTests.ts';

/** Staged paths that make the sweep run: its corpus and the code that reads it.
 *  CHANGELOG.md too, since rewording an entry orphans its translations. */
export const SweepPattern = new RegExp(
    `^(${[...SweepTriggers, 'CHANGELOG\\.md$'].join('|')})`,
);

/** Staged en-US sources whose rewording leaves translations behind. */
export const EnglishPattern =
    /^(src\/locale\/en-US\/sections\/[^/]+\.json|static\/locales\/en-US\/en-US-tutorial(-[a-z]+)?\.json)$/;

export type HookPlan = {
    /** The staged files that make the sweep run, if any do. */
    corpus: string[];
    /** The locales those files belong to, so the sweep can skip the rest. */
    locales: string[];
    /** Whether the updates page must be rebuilt first (CHANGELOG.md staged). */
    updates: boolean;
    /** Staged en-US sources, for the drift warning. */
    english: string[];
    /** Whether the sweep was turned off with WORDPLAY_SKIP_SWEEP. */
    skipped: boolean;
    /** Whether en-US or code the sweeps run is staged, which reaches every locale. */
    code: boolean;
};

export function planHook(
    staged: string[],
    env: NodeJS.ProcessEnv = process.env,
): HookPlan {
    const corpus = staged.filter((file) => SweepPattern.test(file));
    const locales = new Set<string>();
    for (const file of corpus) {
        const match = /^static\/(?:locales|examples)\/([^/]+)\//.exec(file);
        if (match?.[1] !== undefined) locales.add(match[1]);
    }
    return {
        corpus,
        locales: [...locales].sort(),
        updates: corpus.includes('CHANGELOG.md'),
        english: staged.filter((file) => EnglishPattern.test(file)),
        skipped: (env.WORDPLAY_SKIP_SWEEP ?? '') !== '',
        code: corpus.some((file) => file.startsWith('src/')),
    };
}

function stagedFiles(): string[] {
    try {
        return execFileSync('git', ['diff', '--cached', '--name-only'], {
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'pipe'],
        })
            .split('\n')
            .filter((line) => line.length > 0);
    } catch {
        return [];
    }
}

/** A short, honest description of a list of files. */
function describeFiles(files: string[]): string {
    if (files.length <= 3) return files.join(', ');
    return `${files.slice(0, 3).join(', ')} and ${files.length - 3} more`;
}

const Bypass =
    'To commit without these checks once: WORDPLAY_SKIP_SWEEP=1 git commit (or git commit --no-verify to skip formatting too).';

/** What the hook will do, in sentences. */
export function hookLines(plan: HookPlan): string[] {
    const lines: string[] = [
        'Every commit: prettier formats the staged files and stages the result.',
    ];
    if (plan.corpus.length === 0)
        lines.push(
            'Nothing staged feeds localization, so that is all the hook will do.',
        );
    else if (plan.skipped)
        lines.push(
            `Localization files are staged (${describeFiles(plan.corpus)}), but WORDPLAY_SKIP_SWEEP is set, so they won't be checked.`,
        );
    else {
        lines.push(
            `Localization files are staged (${describeFiles(plan.corpus)}), so the hook checks that what they feed is still in step: the generated locale files (names.json, how-to bundles, manifests, choose prompts) and the localized examples${plan.locales.length > 0 ? `, for ${plan.locales.join(', ')}` : ''}. ${plan.code ? 'en-US text or the code the checks run is staged, so every locale is rechecked, which takes several minutes.' : 'Only the locales whose files are staged are rechecked, which takes from a few seconds to a minute.'} It blocks the commit if something is out of step.`,
        );
        if (plan.updates)
            lines.push(
                'CHANGELOG.md is staged, so the updates page data is rebuilt first.',
            );
        lines.push(Bypass);
    }
    if (plan.english.length > 0)
        lines.push(
            `en-US text is staged (${describeFiles(plan.english)}), so the hook will list any strings whose meaning changed. That is a warning, not a block: "npm run l10n -- fix" queues their translations.`,
        );
    return lines;
}

export function hookPreviewLines(): string[] {
    return hookLines(planHook(stagedFiles()));
}

/** Run a command, inheriting the terminal or capturing its output. */
function run(
    command: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    capture: boolean,
): Promise<{ code: number; output: string }> {
    return new Promise((resolve) => {
        let output = '';
        const child = spawn(command, args, {
            env: { ...process.env, ...env },
            stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        });
        child.stdout?.on('data', (data) => (output += data.toString()));
        child.stderr?.on('data', (data) => (output += data.toString()));
        child.on('close', (code) => resolve({ code: code ?? 1, output }));
        child.on('error', (error) =>
            resolve({ code: 1, output: String(error) }),
        );
    });
}

const say = (line: string) => process.stdout.write(line + '\n');

/** The hook itself. Resolves 0 to let the commit through. */
export async function precommit(): Promise<number> {
    const plan = planHook(stagedFiles());

    if (plan.corpus.length > 0 && !plan.skipped) {
        say(
            `l10n: ${describeFiles(plan.corpus)} staged; checking the generated locale files and localized examples they feed${plan.locales.length > 0 ? ` (${plan.locales.join(', ')})` : ''}.`,
        );
        if (plan.updates) {
            const updates = await run('npm', ['run', 'updates'], {}, true);
            if (updates.code !== 0) {
                say(updates.output);
                say(
                    'l10n: CHANGELOG.md could not be turned into the updates page data (above). Fix the entry it names, then commit again.',
                );
                say(Bypass);
                return 1;
            }
        }
        const sweep = await run(
            'npx',
            ['vitest', 'run', '--project=sweep'],
            { WORDPLAY_SWEEP_CHANGED: '1' },
            false,
        );
        if (sweep.code !== 0) {
            say('');
            say(
                'l10n: the commit was stopped because something generated from what you staged is out of step (the failures above name it). Usually the repair is free:',
            );
            say('  npm run l10n -- fix');
            say('then stage what it changed and commit again.');
            say(Bypass);
            return 1;
        }
    }

    if (plan.english.length > 0) {
        // Only now, and dynamically: the drift module reaches the whole basis.
        const { warnStagedDrift } =
            await import('#util/verify-locales/cli/stagedDrift.ts');
        warnStagedDrift();
    }
    return 0;
}
