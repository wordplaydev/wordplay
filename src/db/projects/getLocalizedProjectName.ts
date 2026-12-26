/**
 * Multilingual project names (issue #456).
 *
 * `Project.data.name` is a plain string in storage, but creators may
 * optionally write Wordplay TextLiteral syntax in that field —
 * e.g. `"project"/en"projecto"/es`. When we display a project name we
 * try to parse the string; if it's a TextLiteral with language tags,
 * we pick the translation matching the current locale (via the same
 * `getPreferred(...)` ladder all other language-tagged nodes use).
 * Otherwise we render the raw string unchanged.
 *
 * Validation (used by the project-name TextField) returns either `true`
 * for valid input or a locale-text accessor for the inline error hint —
 * the field doesn't block saving on invalid input, since mid-typing
 * states are necessarily transiently broken.
 */

import type Project from '#db/projects/Project.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type Locales from '#locale/Locales.ts';
import type { LocaleTextAccessor } from '#locale/Locales.ts';
import TextLiteral from '#nodes/TextLiteral.ts';
import { toExpression } from '#parser/parseExpression.ts';
import { TextCloseByTextOpen } from '#parser/Tokenizer.ts';

/** Set of opening text delimiters that signal "this name might be a
 *  TextLiteral and should be parsed before display." Keeps us from
 *  accidentally localizing a plain name like `Adventure` that happens
 *  to parse as some other expression. */
const TextOpenDelimiters = new Set(Object.keys(TextCloseByTextOpen));

/**
 * Parse a name string as a multilingual `TextLiteral`, or return
 * `undefined` if it isn't one. A name is treated as multilingual only
 * when it (a) starts with a text delimiter, (b) parses to a TextLiteral
 * whose every `Translation` has a `language` tag, and (c) round-trips
 * through `toWordplay()` byte-for-byte — that last check catches
 * trailing garbage and unbalanced quotes (the parser is fault-tolerant
 * and produces partial trees on bad input).
 */
export function parseAsMultilingualName(raw: string): TextLiteral | undefined {
    // An absent first character is an empty string, which is not a name.
    const open = raw[0];
    if (open === undefined) return undefined;
    if (!TextOpenDelimiters.has(open)) return undefined;
    let expr;
    try {
        expr = toExpression(raw);
    } catch {
        return undefined;
    }
    if (!(expr instanceof TextLiteral)) return undefined;
    // Require at least one language tag — a bare `"hello"` is not a
    // multilingual name, just a quoted plain name, and should render raw.
    if (!expr.texts.every((t) => t.language !== undefined)) return undefined;
    // Every Translation must have closed cleanly; otherwise the parser
    // recovered from an unterminated string and the source is broken.
    if (!expr.texts.every((t) => t.close !== undefined)) return undefined;
    // Round-trip check catches trailing garbage and embedded
    // UnparsableExpression nodes.
    if (expr.toWordplay() !== raw) return undefined;
    return expr;
}

/**
 * A project name with a suffix (like the remix glyph ⧉) appended — inside each
 * translation when the name is multilingual. Appending to the raw string put
 * the suffix outside the last option's delimiter, which fails the byte
 * round-trip above, so a remixed multilingual name rendered as raw source.
 * Falls back to the plain append whenever a rebuilt option can't be delimited
 * or doesn't validate.
 */
export function withNameSuffix(raw: string, suffix: string): string {
    const plain = `${raw} ${suffix}`;
    const parsed = parseAsMultilingualName(raw);
    if (parsed === undefined) return plain;
    const options: string[] = [];
    for (const text of parsed.texts) {
        const name = `${text.getText()} ${suffix}`;
        const delimiter = !name.includes('"')
            ? '"'
            : !name.includes("'")
              ? "'"
              : undefined;
        if (delimiter === undefined || text.language === undefined)
            return plain;
        options.push(
            `${delimiter}${name}${delimiter}${text.language.toWordplay()}`,
        );
    }
    const joined = options.join('');
    return parseAsMultilingualName(joined) !== undefined ? joined : plain;
}

/**
 * A name with its language tag removed when it has only one, since a tag
 * chooses between names and the creator would otherwise edit `"Band"/en`
 * rather than `Band`. Names in several languages are unchanged.
 */
export function withoutLoneLanguage(raw: string): string {
    const texts = parseAsMultilingualName(raw)?.texts;
    const [only, ...others] = texts ?? [];
    return only === undefined || others.length > 0 ? raw : only.getText();
}

/**
 * The user-facing name for a project: the best-matching translation for
 * the current locale if the name is multilingual, otherwise the raw
 * string. Plain names round-trip unchanged.
 */
export function getLocalizedProjectName(
    project: Project,
    locales: Locales,
): string {
    return getLocalizedName(project.getName(), locales);
}

/** The same, of a name alone: a list of other people's projects holds their
 *  cards, not the projects. */
export function getLocalizedName(raw: string, locales: Locales): string {
    if (raw.length === 0) return '';
    const parsed = parseAsMultilingualName(raw);
    if (!parsed) return raw;
    return parsed.getLocaleText(locales.getLocales()).getText();
}

/**
 * Inline-feedback validator for the project-name TextField. Returns
 * `true` for plain names (any string that doesn't look like a
 * TextLiteral) and well-formed multilingual TextLiterals; returns an
 * error accessor for input that *looks like* it tried to be a
 * TextLiteral but doesn't parse cleanly.
 */
export function validateProjectName(name: string): true | LocaleTextAccessor {
    const open = name[0];
    if (open === undefined) return true;
    if (!TextOpenDelimiters.has(open)) return true;
    if (parseAsMultilingualName(name) !== undefined) return true;
    return (l: LocaleText) => l.ui.project.field.name.invalid;
}
