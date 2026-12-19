/**
 * `l10n translate`: estimate, show the equivalent command, ask, then hand the
 * run to the batch runner, whose board shows each locale's progress and cost.
 * Nothing is spent without either a yes at the prompt or `--yes`.
 */

import { confirm, isCancel } from '@clack/prompts';
import { parseCategorySelection } from '#util/verify-locales/contentCategories.ts';
import { getTranslatedLocales } from '#util/verify-locales/drift.ts';
import type Log from '#util/verify-locales/Log.ts';
import {
    estimateLines,
    estimateLocale,
    readEnglish,
} from '#util/verify-locales/cli/estimate.ts';
import {
    runScript,
    Scripts,
    shellQuote,
} from '#util/verify-locales/cli/run.ts';

export type TranslateRequest = {
    locales: string[];
    flags: string[];
    override: boolean;
    jobs: number | undefined;
};

/** The npm command a request is, so the interactive mode teaches it. */
export function equivalentCommand(request: TranslateRequest): string {
    return [
        'npm run l10n -- translate',
        ...request.locales,
        ...request.flags,
        ...(request.jobs === undefined ? [] : [`--jobs ${request.jobs}`]),
        ...(request.override ? ['--override'] : []),
    ]
        .map((part) => (part.includes(' ') ? part : shellQuote(part)))
        .join(' ');
}

/** The batch runner's arguments for a request. */
export function batchArguments(request: TranslateRequest): string[] {
    return [
        request.override ? 'override' : 'translate',
        ...(request.jobs === undefined ? [] : ['--jobs', String(request.jobs)]),
        ...request.locales,
        ...request.flags,
    ];
}

/** Estimate a request, as printable lines, or an error. */
export function estimateRequest(
    request: TranslateRequest,
): { lines: string[]; empty: boolean } | string {
    const selection = parseCategorySelection(request.flags);
    if (typeof selection === 'string') return selection;
    const english = readEnglish();
    if (english === undefined) return "Couldn't read the en-US locale.";
    const available = getTranslatedLocales();
    const unknown = request.locales.filter((l) => !available.includes(l));
    if (unknown.length > 0)
        return `No locale ${unknown.join(', ')}. Locales are: ${available.join(', ')}.`;
    const locales = request.locales.length > 0 ? request.locales : available;
    const estimates = locales.map((locale) =>
        estimateLocale(
            locale,
            english.locale,
            english.tutorials,
            selection,
            request.override,
        ),
    );
    return {
        lines: estimateLines(estimates),
        // Nothing counted and nothing it can't count: a run would do nothing.
        empty: estimates.every(
            (e) =>
                e.work.strings === 0 &&
                e.categories.every((c) => c.unsized === undefined),
        ),
    };
}

export async function translate(
    log: Log,
    request: TranslateRequest,
    options: { dryRun: boolean; yes: boolean },
): Promise<number> {
    const estimate = estimateRequest(request);
    if (typeof estimate === 'string') {
        log.bad(estimate);
        return 1;
    }
    log.print('header', 'What this would translate');
    for (const line of estimate.lines) log.print('note', line.trimStart(), 1);
    log.print('note', `Command: ${equivalentCommand(request)}`);
    if (options.dryRun) return 0;
    if (estimate.empty) {
        log.print(
            'good',
            request.override
                ? 'Nothing to translate.'
                : 'Nothing to translate. To redo machine translations ($~) anyway, add --override.',
        );
        return 0;
    }

    if (!process.env.ANTHROPIC_API_KEY) {
        log.bad(
            'Translating needs an Anthropic API key. Put ANTHROPIC_API_KEY=<key> in .env.local at the repository root (it is gitignored), then run this again.',
        );
        return 1;
    }
    if (!options.yes) {
        if (process.stdin.isTTY !== true) {
            log.bad(
                'Not a terminal, so nothing can be asked. Pass --yes to translate.',
            );
            return 1;
        }
        const answer = await confirm({
            message: 'Translate now? This spends money.',
        });
        if (isCancel(answer) || !answer) {
            log.print('note', 'Nothing was translated.');
            return 0;
        }
    }
    return runScript(Scripts.batch, batchArguments(request), {
        WORDPLAY_TRANSLATOR: 'claude',
    });
}
