/**
 * What a translate run would buy, before it buys it: how many strings and how
 * much English, per locale, under the same selection the run would use. It is
 * a guide, not a quote. It counts the text the run would send; what that text
 * costs depends on the model's tokenizer, the translation's length, prompt
 * caching and retries, which are estimated with the stated ratios below.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
    DEFAULT_MODEL,
    estimateCost,
} from '#util/verify-locales/ClaudeTranslator.ts';
import {
    localePrefixMatches,
    type Selection,
} from '#util/verify-locales/contentCategories.ts';
import { readJSON } from '#util/verify-locales/drift.ts';
import { readLocale } from '#util/verify-locales/localeFiles.ts';
import type LocalePath from '#util/verify-locales/LocalePath.ts';
import { collectingLog } from '#util/verify-locales/Log.ts';
import { getTutorialPath } from '#util/verify-locales/TutorialSchema.ts';
import {
    changelogNeedsTranslation,
    changelogScope,
    readStructuralBundle,
    readTranslations,
} from '#util/verify-locales/verifyChangelog.ts';
import {
    getCheckableLocalePairs,
    shouldStringBeMachineTranslated,
} from '#util/verify-locales/verifyLocale.ts';
import { getTranslatableTutorialPairs } from '#util/verify-locales/verifyTutorial.ts';
import type Tutorial from '../../../tutorial/Tutorial';
import { TutorialModes } from '../../../tutorial/TutorialMode';

/** English characters per token, about right for English prose. */
export const CharactersPerToken = 4;
/** Output tokens per input token: a translation is often longer than its
 *  English, and much longer in tokens for scripts a tokenizer splits finely. */
export const OutputRatio = 1.5;
/** Uncached input sent alongside the text (instructions, glossary, context),
 *  as a multiple of the text itself. */
export const OverheadRatio = 1;

export type Work = { strings: number; characters: number };

export type CategoryWork = {
    category: string;
    work: Work;
    /** Work the estimate can't size, said rather than counted as zero. */
    unsized?: string;
};

export type LocaleEstimate = {
    locale: string;
    categories: CategoryWork[];
    work: Work;
    dollars: number | undefined;
};

const none: Work = { strings: 0, characters: 0 };
const add = (a: Work, b: Work): Work => ({
    strings: a.strings + b.strings,
    characters: a.characters + b.characters,
});

const lengthOf = (value: string | string[] | undefined) =>
    value === undefined
        ? 0
        : typeof value === 'string'
          ? value.length
          : value.reduce((sum, text) => sum + text.length, 0);

/** The English behind every pair the target would send. */
function pairWork(
    pairs: LocalePath[],
    source: object,
    override: boolean,
    include: (pair: LocalePath) => boolean = () => true,
): Work {
    let work = none;
    for (const pair of pairs) {
        const texts =
            typeof pair.value === 'string' ? [pair.value] : pair.value;
        if (
            !texts.some((text) =>
                shouldStringBeMachineTranslated(text, override),
            )
        )
            continue;
        if (!include(pair)) continue;
        work = add(work, {
            strings: 1,
            characters: lengthOf(pair.resolve(source)),
        });
    }
    return work;
}

/** Dollars for an amount of English, by the ratios above, on the default model. */
export function dollarsFor(work: Work): number | undefined {
    const tokens = work.characters / CharactersPerToken;
    return estimateCost({
        model: DEFAULT_MODEL,
        requests: 0,
        inputTokens: tokens * (1 + OverheadRatio),
        outputTokens: tokens * OutputRatio,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        thinkingTokens: 0,
    });
}

function howToWork(locale: string, override: boolean, ids: string[]): Work {
    const english = path.join('static', 'locales', 'en-US', 'how');
    const target = path.join('static', 'locales', locale, 'how');
    if (!fs.existsSync(english)) return none;
    let work = none;
    for (const file of fs.readdirSync(english)) {
        if (!file.endsWith('.txt')) continue;
        if (ids.length > 0 && !ids.includes(file.replace(/\.txt$/, '')))
            continue;
        // A how-to carries no write status, so only a missing one is known to
        // need buying, and under override every one named is bought again.
        const exists = fs.existsSync(path.join(target, file));
        if (exists && !(override && ids.length > 0)) continue;
        work = add(work, {
            strings: 1,
            characters: fs.statSync(path.join(english, file)).size,
        });
    }
    return work;
}

function changelogWork(
    locale: string,
    override: boolean,
    versions: string[],
): Work {
    const bundle = readStructuralBundle();
    if (bundle === undefined) return none;
    const translated = readTranslations(locale);
    // The same texts and the same question verifyChangelog asks of them, or a
    // run narrowed to one release is priced as if it bought every one.
    const { texts, named } = changelogScope(bundle, versions);
    let work = none;
    for (const [id, markup] of texts)
        if (changelogNeedsTranslation(translated[id], override, named.has(id)))
            work = add(work, { strings: 1, characters: markup.length });
    return work;
}

/** What translating one locale under a selection would send. */
export function estimateLocale(
    locale: string,
    english: object,
    englishTutorials: Map<string, Tutorial>,
    selection: Selection,
    override: boolean,
): LocaleEstimate {
    const categories: CategoryWork[] = [];
    const { log } = collectingLog();

    if (selection.isIncluded('locale')) {
        const text = readLocale(log, locale);
        const prefixes = selection.localePrefixes();
        categories.push({
            category: 'locale',
            work:
                text === undefined
                    ? none
                    : pairWork(
                          getCheckableLocalePairs(text),
                          english,
                          override,
                          (pair) =>
                              prefixes.length === 0 ||
                              prefixes.some((prefix) =>
                                  localePrefixMatches(pair.toString(), prefix),
                              ),
                      ),
        });
    }
    for (const mode of TutorialModes) {
        const category = mode === 'quick' ? 'quick' : 'tutorial';
        if (!selection.isIncluded(category)) continue;
        const lessons = readJSON<Tutorial>(getTutorialPath(locale, mode));
        const source = englishTutorials.get(mode);
        categories.push({
            category,
            work:
                lessons === undefined || source === undefined
                    ? none
                    : pairWork(
                          getTranslatableTutorialPairs(lessons),
                          source,
                          override,
                      ),
        });
    }
    if (selection.isIncluded('howto'))
        categories.push({
            category: 'howto',
            work: howToWork(locale, override, selection.howtoIds()),
        });
    if (selection.isIncluded('changelog'))
        categories.push({
            category: 'changelog',
            work: changelogWork(
                locale,
                override,
                selection.changelogVersions(),
            ),
        });
    if (selection.isExplicitlyIncluded('example'))
        categories.push({
            category: 'example',
            work: none,
            unsized: 'gallery examples are sized only by translating them',
        });
    if (selection.isIncluded('emoji'))
        categories.push({
            category: 'emoji',
            work: none,
            unsized: 'emoji names, a few cents a locale',
        });

    const work = categories.reduce((sum, c) => add(sum, c.work), none);
    return { locale, categories, work, dollars: dollarsFor(work) };
}

/** The English sources an estimate compares against, read once per run. */
export function readEnglish():
    { locale: object; tutorials: Map<string, Tutorial> } | undefined {
    const { log } = collectingLog();
    const locale = readLocale(log, 'en-US');
    if (locale === undefined) return undefined;
    const tutorials = new Map<string, Tutorial>();
    for (const mode of TutorialModes) {
        const tutorial = readJSON<Tutorial>(getTutorialPath('en-US', mode));
        if (tutorial !== undefined) tutorials.set(mode, tutorial);
    }
    return { locale, tutorials };
}

/** The estimate, as lines to print. */
export function estimateLines(estimates: LocaleEstimate[]): string[] {
    const total = estimates.reduce((sum, e) => add(sum, e.work), none);
    const dollars = dollarsFor(total);
    const lines = estimates
        .filter((estimate) => estimate.work.strings > 0)
        .map(
            (estimate) =>
                `  ${estimate.locale.padEnd(12)} ${String(estimate.work.strings).padStart(6)} strings  ${String(Math.round(estimate.work.characters / 1000)).padStart(5)}k chars  ${estimate.dollars === undefined ? '' : `≈$${estimate.dollars.toFixed(2)}`}  (${estimate.categories
                    .filter((c) => c.work.strings > 0)
                    .map((c) => `${c.category} ${c.work.strings}`)
                    .join(', ')})`,
        );
    const unsized = [
        ...new Set(
            estimates.flatMap((e) =>
                e.categories.flatMap((c) =>
                    c.unsized === undefined ? [] : [c.unsized],
                ),
            ),
        ),
    ];
    return [
        ...(lines.length > 0
            ? lines
            : ['  Nothing is unwritten or revised in what was chosen.']),
        `  Total: ${total.strings} strings, ${Math.round(total.characters / 1000)}k characters of English${dollars === undefined ? '' : `, ≈$${dollars.toFixed(2)}`} on ${DEFAULT_MODEL}.`,
        ...unsized.map((note) => `  Not counted: ${note}.`),
        `  A rough guide: it assumes ${CharactersPerToken} characters per token, translations ${OutputRatio}× as long, and prompt overhead ${OverheadRatio}× the text. Retries and repairs cost extra.`,
    ];
}
