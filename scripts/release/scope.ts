/**
 * What a release has to translate, decided from the files it changes since the
 * last release. A full translation run checks every locale's every string and
 * took 12 of a 21-minute release that only had one changelog entry to buy, so
 * a release that changes no translatable source buys only its changelog.
 */

/** `changelog`: only the updates page's new entries. `everything`: a full run. */
export type TranslationScope = 'changelog' | 'everything';

/** Where translatable sources live: locale text and its en-US declarations,
 *  tutorials and how-tos (under static/locales), gallery examples, and kits. */
const TranslatableSource =
    /^(static\/locales\/|src\/locale\/|static\/examples\/|src\/db\/kits\/sources\/)/;

/** A locale's changelog translations: editing them is changelog work, and a
 *  hand repair of them would otherwise make the next release a full run. */
const ChangelogTranslations = /^static\/locales\/[^/]+\/[^/]+-updates\.json$/;

export function translationScope(changed: string[]): TranslationScope {
    return changed.some(
        (file) =>
            TranslatableSource.test(file) && !ChangelogTranslations.test(file),
    )
        ? 'everything'
        : 'changelog';
}

/** The lines a translation run ends with that say what it cost, without color:
 *  each model's usage, then the total. A batch also prints one estimate per
 *  child, which is why only the run's closing usage section is read. */
export function translationCost(output: string): string[] {
    const plain = output.replace(/\u001B\[[0-9;]*m/g, '');
    const lines = plain.split('\n').map((line) => line.trim());
    const usage = lines.lastIndexOf('▸ API usage');
    if (usage < 0) return [];
    const cost: string[] = [];
    for (const line of lines.slice(usage + 1)) {
        if (!line.startsWith('·')) break;
        cost.push(line.slice(1).trim());
    }
    return cost;
}
