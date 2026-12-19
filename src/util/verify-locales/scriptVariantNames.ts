import { existsSync, mkdirSync, readFileSync } from 'fs';
import path from 'path';
import { getLocaleScript } from '#locale/LocaleText.ts';
import { isStringArray } from '#util/guards.ts';
import writeFormatted from '#util/verify-locales/writeFormatted.ts';

/**
 * CLDR names things (emoji, months, eras) per language, and a language's data
 * is in its dominant script: there is no Roman Urdu in CLDR, only Arabic-script
 * Urdu. A locale that names its own script (#1457) therefore takes its *names*
 * from English CLDR and has them translated, keeping only the structure
 * (patterns, calendar) from its language's data.
 */
export function namesNeedTranslation(locale: string): boolean {
    return getLocaleScript(locale) !== undefined;
}

/** Translates English names into the locale; `null` where one failed. */
export type NameTranslator = (
    names: string[],
) => Promise<(string | null)[] | undefined>;

/** Where a locale records the English names it keeps. Under `src/locale` because
 *  a release commits only locale directories, and not served to readers. */
function keptNamesFile(locale: string): string {
    return path.join('src', 'locale', 'keptNames', `${locale}.json`);
}

/** The English names a locale was asked to translate and kept, like "pizza". */
export function readKeptNames(locale: string): Set<string> {
    const file = keptNamesFile(locale);
    if (!existsSync(file)) return new Set();
    const names: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return new Set(isStringArray(names) ? names : []);
}

export async function writeKeptNames(
    locale: string,
    kept: ReadonlySet<string>,
): Promise<void> {
    if (kept.size === 0) return;
    const file = keptNamesFile(locale);
    mkdirSync(path.dirname(file), { recursive: true });
    // Sorted by code unit, so the file never depends on who generated it.
    await writeFormatted(file, JSON.stringify([...kept].sort()));
}

/**
 * Translate a list of English names, reusing what an earlier run produced.
 *
 * A previous value that differs from its English is a translation and is kept,
 * so a re-run buys only what is new, and a run with no translator at all (a
 * standalone `npm run datetimes`) keeps every name it has rather than
 * regenerating them in the wrong script. One still equal to its English looks
 * the same whether it was never translated or is a loanword, so an answer that is
 * the English itself is added to `kept`, and a name in `kept` is never bought
 * again; before that, every release paid for hundreds of loanwords and got back
 * a different answer for some. Remove a name from the file to ask again. `limit`
 * caps how many are bought, so a run can be sampled before it is paid for in
 * full; the rest stay English and are picked up by the next run.
 */
export async function translateNames(
    english: string[],
    previous: (string | undefined)[],
    translate: NameTranslator | undefined,
    limit = Infinity,
    /** Added to as names come back unchanged; see `readKeptNames`. */
    kept: Set<string> = new Set(),
): Promise<string[]> {
    const result = english.map((name, index) => {
        const prior = previous[index];
        return prior !== undefined && prior !== name ? prior : undefined;
    });
    const wanted = Array.from(
        new Set(
            english.filter(
                (name, index) => result[index] === undefined && !kept.has(name),
            ),
        ),
    ).slice(0, limit);
    const translated = new Map<string, string>();
    if (translate !== undefined && wanted.length > 0) {
        const answers = (await translate(wanted)) ?? [];
        wanted.forEach((name, index) => {
            const answer = answers[index];
            if (typeof answer !== 'string' || answer.trim().length === 0)
                return;
            translated.set(name, answer.trim());
            if (answer.trim() === name) kept.add(name);
        });
    }
    return english.map(
        (name, index) => result[index] ?? translated.get(name) ?? name,
    );
}
