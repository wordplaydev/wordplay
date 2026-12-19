import type LocaleText from '#locale/LocaleText.ts';
import { withoutAnnotations } from '#locale/withoutAnnotations.ts';

/** A link to one of Wordplay's own pages, by its first path segment. */
const PageLink = /<([^@<>]+)@(https:\/\/wordplay\.dev\/([a-z]+)\/?)>/gu;

/** What a page is called in a locale: the header the page itself shows. */
function pageName(text: LocaleText, route: string): string | undefined {
    for (const [key, page] of Object.entries(text.ui.page)) {
        if (key !== route) continue;
        if (
            typeof page === 'object' &&
            page !== null &&
            'header' in page &&
            typeof page.header === 'string'
        ) {
            const name = withoutAnnotations(page.header);
            return name === '' ? undefined : name;
        }
    }
    return undefined;
}

/**
 * Give a link to one of Wordplay's pages the name that page has in the target
 * locale, where the English link is the page's English name. The translator
 * sees a link's address masked, so it can't know which page a link names and
 * guesses: one release linked to the updates page under eight names its own
 * interface doesn't use. Deterministic, and only when the English is exactly
 * the page's name, so a link that describes ("the Updates page") is left to
 * the translation's grammar.
 */
export function namePageLinks(
    source: string,
    translated: string,
    english: LocaleText,
    target: LocaleText,
): string {
    const named = new Map<string, string>();
    for (const [, label, url, route] of source.matchAll(PageLink)) {
        if (label === undefined || url === undefined || route === undefined)
            continue;
        if (label.trim() !== pageName(english, route)) continue;
        const local = pageName(target, route);
        if (local !== undefined) named.set(url, local);
    }
    if (named.size === 0) return translated;
    return translated.replace(PageLink, (link, _label, url: string) => {
        const local = named.get(url);
        return local === undefined ? link : `<${local}@${url}>`;
    });
}
