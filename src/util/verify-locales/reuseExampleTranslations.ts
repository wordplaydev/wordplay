/**
 * What a localized example already says, keyed by the English it translated.
 *
 * A master example that changes shape makes every locale's copy divergent, and
 * a divergent copy used to be bought again whole — every doc, text, and name —
 * when usually one or two of them changed. Since a localized copy is exactly
 * `translateProjectContent`'s rewrite of the master it was made from, the old
 * pairing can be recovered without any model: rewrite that old master again
 * with a translator that answers every unit with a numbered placeholder, and
 * walk the result beside the shipped copy. The two are the same program except
 * where a placeholder stands, so each placeholder lines up with the words the
 * locale actually shipped for that unit. Anything that doesn't line up — a
 * hand edit, a copy made from a different master — seeds nothing, and the file
 * is bought whole as before.
 */

import { execFileSync } from 'node:child_process';
import Project from '#db/projects/Project.ts';
import translateProjectContent from '#db/projects/translateProjectContent.ts';
import {
    normalizeSoftBreaks,
    type RawTranslator,
} from '#db/translateMarkup.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import type { Locale } from '#locale/Locale.ts';
import type LocaleText from '#locale/LocaleText.ts';
import Markup from '#nodes/Markup.ts';
import type Node from '#nodes/Node.ts';
import Source from '#nodes/Source.ts';
import type Spaces from '#parser/Spaces.ts';
import Token from '#nodes/Token.ts';
import Translation from '#nodes/Translation.ts';
import { parseSerializedProject } from '../../examples/examples';

/** Letters and digits only, so the placeholder is a valid name, a plain text,
 *  and a one-word paragraph alike. Matched without case, because a structure's
 *  name is capitalized on its way back. */
const placeholder = (index: number) => `zxq${index}qxz`;
const PlaceholderPattern = /^zxq(\d+)qxz$/i;

function toProject(serialized: string, id: string): Project | undefined {
    const parsed = parseSerializedProject(serialized, id);
    const [main, ...rest] = parsed.sources.map(
        (source) => new Source(source.names, source.code),
    );
    return main === undefined
        ? undefined
        : Project.make(null, id, main, rest, DefaultLocale);
}

/** A doc's text exactly as `translateProjectContent` reads it for a unit. */
function markupText(markup: Markup, spaces: Spaces): string {
    return markup.paragraphs
        .map((paragraph) => normalizeSoftBreaks(paragraph.toWordplay(spaces)))
        .join('\n\n');
}

/** A text option's words, as `translateProjectContent` reads them. */
function translationText(translation: Translation): string | undefined {
    return translation.segments.every((segment) => segment instanceof Token)
        ? translation.segments.map((segment) => segment.toWordplay()).join('')
        : undefined;
}

/** Which placeholder this node is, if it is nothing but one. */
function placeholderIn(node: Node): number | undefined {
    const text =
        node instanceof Token
            ? node.getText()
            : node instanceof Translation
              ? translationText(node)
              : node instanceof Markup
                ? node.toWordplay().trim()
                : undefined;
    const match = text === undefined ? null : PlaceholderPattern.exec(text);
    return match === null ? undefined : Number(match[1]);
}

/** What a placeholder lined up with, and whether that was a name. */
type Found = { text: string; name: boolean };

/** What a shipped copy says, by the English it translated. `names` holds the
 *  finished identifiers among them, which have to be written back exactly
 *  rather than passed through the naming rules again. */
export type Recovered = {
    units: Map<string, string>;
    names: Map<string, string>;
};

/**
 * Walk the placeholder rewrite beside the shipped copy, recording what the
 * copy holds wherever the rewrite holds a placeholder. False when the two
 * stop being the same program.
 */
function align(
    rewritten: Node,
    shipped: Node,
    spaces: Spaces,
    found: Map<number, Found>,
): boolean {
    const index = placeholderIn(rewritten);
    if (index !== undefined) {
        const text =
            shipped instanceof Token
                ? shipped.getText()
                : shipped instanceof Translation
                  ? translationText(shipped)
                  : shipped instanceof Markup
                    ? markupText(shipped, spaces)
                    : undefined;
        if (text === undefined) return false;
        if (!found.has(index))
            found.set(index, { text, name: shipped instanceof Token });
        return true;
    }
    if (rewritten.constructor !== shipped.constructor) return false;
    const these = rewritten.getChildren();
    const those = shipped.getChildren();
    if (these.length !== those.length) return false;
    return these.every((child, i) => {
        const other = those[i];
        return other !== undefined && align(child, other, spaces, found);
    });
}

/**
 * English unit → the locale's shipped words, recovered from the master a
 * localized copy was made from. Undefined when the copy can't be aligned with
 * it, which means nothing can be reused.
 */
export async function recoverExampleTranslations(
    id: string,
    previousMaster: string,
    shippedCopy: string,
    sourceLocale: Locale,
    targetLocale: Locale,
    localeText: LocaleText | undefined,
): Promise<Recovered | undefined> {
    const master = toProject(previousMaster, id);
    const shipped = toProject(shippedCopy, id);
    if (master === undefined || shipped === undefined) return undefined;

    const english: string[] = [];
    const answer: RawTranslator = async (texts) =>
        texts.map((text) => placeholder(english.push(text) - 1));
    const rewritten = await translateProjectContent(
        master,
        sourceLocale,
        targetLocale,
        answer,
        localeText,
        /* replace */ true,
        { preserveTagged: true },
    );
    if (rewritten === null) return undefined;

    const theseSources = rewritten.getSources();
    const thoseSources = shipped.getSources();
    if (theseSources.length !== thoseSources.length) return undefined;
    const found = new Map<number, Found>();
    for (const [index, source] of theseSources.entries()) {
        const other = thoseSources[index];
        if (other === undefined || !align(source, other, other.spaces, found))
            return undefined;
    }

    const recovered: Recovered = { units: new Map(), names: new Map() };
    for (const [index, { text, name }] of found) {
        const original = english[index];
        if (original === undefined || recovered.units.has(original)) continue;
        recovered.units.set(original, text);
        if (name) recovered.names.set(original, text);
    }
    return recovered;
}

/**
 * A translator that answers from what was recovered and sends only the rest
 * on, so a master edit costs what it changed rather than the whole program.
 * `onMiss` hears how many strings it had to buy.
 */
export function reusingTranslator(
    recovered: Map<string, string>,
    translate: RawTranslator,
    onMiss?: (count: number) => void,
): RawTranslator {
    return async (texts, from, to, context) => {
        const missing = texts.filter((text) => !recovered.has(text));
        onMiss?.(missing.length);
        const bought =
            missing.length === 0
                ? []
                : await translate(missing, from, to, context);
        if (bought === null) return null;
        const fresh = new Map<string, string | undefined>(
            missing.map((text, index) => [text, bought[index]]),
        );
        return texts.map((text) => recovered.get(text) ?? fresh.get(text));
    };
}

/**
 * The master as it stood when a localized copy was last committed, which is
 * the master that copy was translated from. Undefined outside a repository or
 * for a copy never committed.
 */
export function previousMasterOf(
    masterPath: string,
    copyPath: string,
): string | undefined {
    try {
        const commit = execFileSync(
            'git',
            ['log', '-1', '--format=%H', '--', copyPath],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
        ).trim();
        if (commit === '') return undefined;
        return execFileSync('git', ['show', `${commit}:${masterPath}`], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
    } catch {
        return undefined;
    }
}
