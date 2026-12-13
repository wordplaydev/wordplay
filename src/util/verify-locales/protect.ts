/**
 * Protection and repair helpers for keeping Wordplay-specific syntax —
 * `\code\` blocks, `@Concept` links, and `$name` mentions — intact across a
 * machine translation round-trip. Extracted from `translate.ts` so backends can
 * share them; `translate.ts` re-exports everything here so existing importers
 * (and `translate.test.ts`) are unaffected.
 *
 * Two categories live here today:
 *  - Genuinely cross-backend repair: `splitMarkupAndCode`, `restoreReferences`,
 *    `repairMentionsPositional`, `preserveBalancedDelimiters`, the patterns.
 *  - Google/HTML-specific wrapping: `wrapProtected`/`wrapMentions`,
 *    `unwrapProtected`/`unwrapMentions`, `decodeHtmlEntities`. These pair with
 *    Google's `format: 'html'` + `translate="no"` round-trip and will NOT be
 *    used by the Claude backend (which uses extract-and-reinsert via
 *    `splitMarkupAndCode` + structured output instead).
 *
 * TODO (Phase 1): make the span/HTML wrapping translator-specific — move it to
 * the Google backend and keep only the cross-backend repair helpers shared.
 */

import { getPluralBranches } from '#locale/templateInputs.ts';
import {
    ConceptRegExPattern,
    MentionRegEx,
    TextCloseByTextOpen,
} from '#parser/Tokenizer.ts';
import { DOCS_SYMBOL } from '#parser/Symbols.ts';
import { ExternalExamplePattern } from '#parser/Tokenizer.ts';
import type Log from '#util/verify-locales/Log.ts';
import { last, matchGroups, must } from '#util/nullable.ts';

/** Wrap each `$name` mention in a `<span translate="no">` so Google Translate
 *  preserves it verbatim. Returns the wrapped string. The negative lookbehind
 *  keeps `$$N` (literal-dollar escape) from being treated as a mention. */
export function wrapMentions(text: string): string {
    return text.replace(
        new RegExp(`(?<!\\$)${MentionRegEx}`, 'gu'),
        (m) => `<span translate="no">${m}</span>`,
    );
}

/** Strip the wrappers we added in `wrapMentions`/`wrapProtected`, keeping their
 *  inner text. Uses a non-greedy any-character match so code-block content with
 *  `<` (e.g. comparisons like `2 < 3`) survives the round-trip. */
export function unwrapMentions(text: string): string {
    return text.replace(
        /<span\s+translate="no">([\s\S]*?)<\/span>/g,
        (_m, inner: string) => inner,
    );
}

/** Backwards-compatible alias for `unwrapMentions` — the unwrap step is the
 *  same regardless of which constructs were wrapped. */
export const unwrapProtected = unwrapMentions;

/** Walk a markup string and split it into alternating markup and code
 *  segments. Code segments are delimited by `\`; the delimiters are kept on
 *  the segment so wrapping preserves them verbatim. An unclosed trailing
 *  segment is treated as code so its content (including the opening `\`) is
 *  protected together.
 *
 *  A `¶…¶` doc inside an example is prose, so quote characters in it are inert
 *  (see the `doc` frame below). Without that, one possessive apostrophe in an
 *  example's doc leaves the example open and swallows everything after it —
 *  which is what silently truncated three doc arrays in all 29 locales, since
 *  `hasOutOfExampleBreak` and `splitDocParagraphs` both build on this. */
/** The tokenizer's own external-example rule, anchored the same way it lexes. */
const ExternalExample = ExternalExamplePattern.pattern;

export function splitMarkupAndCode(
    text: string,
): Array<{ kind: 'markup' | 'code'; text: string }> {
    const segments: Array<{ kind: 'markup' | 'code'; text: string }> = [];
    let buffer = '';
    // Contexts entered since leaving markup; empty means we're in markup. A `\`
    // delimits an example only at the top level — inside a text literal it opens
    // an embedded expression (`\expr\`), and inside that expression a text literal
    // can nest again. We track that nesting instead of toggling on every `\`;
    // otherwise `\"sums \1 + 2\, \2 + 3\"\` is shredded into stray `\, \` pieces
    // (which parse as bogus `,` examples) and the inner expressions leak to markup.
    const stack: Array<
        { kind: 'code' } | { kind: 'doc' } | { kind: 'text'; close: string }
    > = [];
    // Indexed rather than `for…of` so the top level can look ahead for an
    // external example. Only BMP delimiters are compared, so iterating UTF-16
    // units rather than code points changes nothing.
    for (let index = 0; index < text.length; index++) {
        // The loop condition keeps `index` inside the text.
        const c = must(text[index], 'a character');
        if (stack.length === 0) {
            if (c === '\\') {
                // An external example (`\py| a = 5\js| let a = 5;\`) is tag-first
                // and holds several `\` of its own, so toggling on each one leaves
                // it open and swallows the prose after it — which is why the one
                // string in the corpus that uses one shipped its trailing sentence
                // in English, spaces and all, in every locale.
                const external = ExternalExample.exec(text.slice(index));
                if (external !== null) {
                    if (buffer.length > 0)
                        segments.push({ kind: 'markup', text: buffer });
                    segments.push({ kind: 'code', text: external[0] });
                    buffer = '';
                    index += external[0].length - 1;
                    continue;
                }
                if (buffer.length > 0)
                    segments.push({ kind: 'markup', text: buffer });
                buffer = '\\';
                stack.push({ kind: 'code' });
            } else buffer += c;
            continue;
        }
        buffer += c;
        // An empty stack is handled above, so there is always a frame here.
        const top = must(last(stack), 'a context frame');
        if (top.kind === 'code') {
            if (c === '\\') {
                stack.pop();
                // Closing the top-level example ends the code segment; closing a
                // nested interpolation just returns us to its text literal.
                if (stack.length === 0) {
                    segments.push({ kind: 'code', text: buffer });
                    buffer = '';
                }
            } else if (c === DOCS_SYMBOL) stack.push({ kind: 'doc' });
            else {
                const close = TextCloseByTextOpen[c];
                if (close !== undefined) stack.push({ kind: 'text', close });
            }
        } else if (top.kind === 'doc') {
            // A `¶…¶` doc is prose, so an apostrophe in it is an apostrophe, not a
            // delimiter — the rule `hasUnclosedText` already applies. A doc can still
            // hold an example, so `\` still nests.
            if (c === DOCS_SYMBOL) stack.pop();
            else if (c === '\\') stack.push({ kind: 'code' });
        } else if (c === '\\') stack.push({ kind: 'code' });
        else if (c === top.close) stack.pop();
    }
    if (buffer.length > 0)
        segments.push({
            kind: stack.length === 0 ? 'markup' : 'code',
            text: buffer,
        });
    return segments;
}

/** Split markup into paragraphs at blank lines, but never inside `\…\` example
 *  code, where blank lines are legitimate content (e.g. multi-paragraph doc
 *  literals, blank lines in multi-line code). Built on `splitMarkupAndCode`, so
 *  unbalanced delimiters in corrupted input degrade to a trailing code segment
 *  that is never split. Paragraphs are trimmed and empties dropped. */
export function splitDocParagraphs(text: string): string[] {
    const paragraphs: string[] = [];
    let current = '';
    for (const segment of splitMarkupAndCode(text)) {
        if (segment.kind === 'code') current += segment.text;
        else {
            const parts = segment.text.split(/\n{2,}/);
            current += parts[0];
            for (const part of parts.slice(1)) {
                paragraphs.push(current);
                current = part;
            }
        }
    }
    paragraphs.push(current);
    return paragraphs.map((p) => p.trim()).filter((p) => p.length > 0);
}

/** Whether markup contains a paragraph break outside example code — the one
 *  thing a markup array element must never contain, since element boundaries
 *  are the paragraph breaks. */
export function hasOutOfExampleBreak(text: string): boolean {
    return splitMarkupAndCode(text).some(
        (segment) => segment.kind === 'markup' && /\n{2,}/.test(segment.text),
    );
}

/** The leading annotation markers ($?/$!/$~, see #locale/Annotations) on a
 *  locale string, or the empty string if unannotated. */
export function leadingAnnotations(text: string): string {
    return text.match(/^(?:\$[?!~])+/)?.[0] ?? '';
}

const PROTECT_OPEN = '<span translate="no">';
const PROTECT_CLOSE = '</span>';

/** Wrap each `\…\` code block, each `@Concept` link in markup, and each
 *  `$name` mention in a `<span translate="no">` so Google Translate preserves
 *  them verbatim. Code blocks are wrapped whole (delimiters included); concept
 *  links and mentions inside code blocks are already protected by the
 *  surrounding wrap and aren't double-wrapped. */
export function wrapProtected(text: string): string {
    const conceptPattern = new RegExp(ConceptRegExPattern, 'gu');
    const mentionPattern = new RegExp(`(?<!\\$)${MentionRegEx}`, 'gu');
    return splitMarkupAndCode(text)
        .map((seg) => {
            if (seg.kind === 'code')
                return `${PROTECT_OPEN}${seg.text}${PROTECT_CLOSE}`;
            return seg.text
                .replace(
                    conceptPattern,
                    (m) => `${PROTECT_OPEN}${m}${PROTECT_CLOSE}`,
                )
                .replace(
                    mentionPattern,
                    (m) => `${PROTECT_OPEN}${m}${PROTECT_CLOSE}`,
                );
        })
        .join('');
}

/** Decode the HTML entities Google Translate emits when `format: 'html'`. */
export function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&#(\d+);/g, (_m, code: string) =>
            String.fromCodePoint(parseInt(code, 10)),
        )
        .replace(/&#x([0-9a-fA-F]+);/g, (_m, code: string) =>
            String.fromCodePoint(parseInt(code, 16)),
        )
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

/**
 * Safety net for the no-translate wrapper. If the translated string ends up
 * with the same *count* of mentions as the source but their text differs
 * (e.g. transliterated, capitalized, or partially eaten), rewrite them
 * positionally using the source's ordered mention list.
 *
 * Leaves the translation alone when counts disagree — those cases need
 * human review, and the locale verifier will surface them.
 */
export function repairMentionsPositional(
    before: string,
    after: string,
): string {
    const sourceMentions = Array.from(
        before.matchAll(new RegExp(MentionRegEx, 'gu')),
    ).map((m) => m[0]);
    if (sourceMentions.length === 0) return after;
    // Find anything in `after` that starts with `$` and runs until the next
    // whitespace, punctuation, or symbol — broader than `MentionRegEx` so we
    // catch mangled non-ASCII tails like `$المتوقع`. The `\p{P}\p{S}` Unicode
    // classes cover script-specific punctuation like Arabic comma `،`,
    // Chinese 。, etc.
    const looseRe = /(?<!\$)\$[^\s\p{P}\p{S}]+/gu;
    // In a script written without spaces the loose match runs on into the
    // sentence (`$permissionをブロック`), so only the ASCII name the tokenizer
    // reads is the mention; replacing the whole match deleted the words after it.
    const nameRe = new RegExp(`^${MentionRegEx}`, 'u');
    const afterMentions = Array.from(after.matchAll(looseRe)).map((m) => {
        const loose = matchGroups(m)[0];
        const name = loose.match(nameRe)?.[0];
        return name === undefined
            ? { name: loose, rest: '' }
            : { name, rest: loose.slice(name.length) };
    });
    if (afterMentions.length !== sourceMentions.length) return after;
    // A translation may put inputs in another order, as its grammar needs, so
    // only a name the source lacks is repaired; rewriting every mention into
    // source order swapped correctly reordered inputs (`$lower`/`$higher`).
    const missing = [...sourceMentions];
    for (const { name } of afterMentions) {
        const index = missing.indexOf(name);
        if (index >= 0) missing.splice(index, 1);
    }
    if (missing.length === 0) return after;
    const unknown = afterMentions.filter(
        ({ name }) => !sourceMentions.includes(name),
    );
    if (unknown.length !== missing.length) return after;
    let i = 0;
    // One replacement per match, and the two mention lists are the same length.
    return after.replace(looseRe, (loose) => {
        const mention = must(afterMentions[i++], 'a translated mention');
        if (sourceMentions.includes(mention.name)) return loose;
        return must(missing.shift(), 'a missing mention') + mention.rest;
    });
}

/**
 * Whether a translation lost or malformed a plural branch its source has.
 *
 * A `$#name[…]` selects one wording per plural form, and a translation that
 * keeps the arms but drops the `$#name` in front of them reads as a literal
 * bracket — the whole message, brackets and bars included, spoken aloud. The
 * positional mention repair can't see it: an arm that repeats the other inputs
 * (as a language whose verb agrees with the count must) leaves the mention
 * counts nowhere near each other, so it correctly declines to guess.
 *
 * Checked against the source rather than a field path so it works on the same
 * (source, translation) pair the other guards here take. `forms` is the target
 * locale's count, since that — not English's two — is how many arms it needs.
 *
 * Returns the offending input's name, or undefined when every branch survived.
 */
export function mismatchedPluralBranch(
    source: string,
    translation: string,
    forms: number,
): string | undefined {
    const expected = getPluralBranches(source);
    if (expected.length === 0) return undefined;
    const found = getPluralBranches(translation);
    for (const branch of expected) {
        const match = found.find((f) => f.name === branch.name);
        if (match === undefined || match.arms !== forms) return branch.name;
    }
    return undefined;
}

/**
 * Keep the source string when the translation's `\…\` example delimiters don't
 * balance. Google sometimes reorders the no-translate spans (notably in RTL
 * locales), orphaning a `\`; the resulting unclosed example breaks markup
 * tokenization for the whole doc. Source strings always have an even number of
 * `\`, so an odd count in the translation means it's broken — fall back to the
 * source (it'll show as still-needing-translation, not as a hard parse error).
 */
export function preserveBalancedDelimiters(
    log: Log,
    source: string,
    translation: string,
    targetLocale: string,
): string {
    const mismatched = mismatchedDelimiter(source, translation);
    if (mismatched === undefined) return translation;
    log.warning(
        `Kept the source for a string a translator left with a mismatched ${mismatched} delimiter in ${targetLocale}.`,
    );
    return source;
}

/**
 * Compare a translation's code (`\…\`) and formatted (`` `…` ``) delimiter counts
 * against its source. These delimiters are structural — localization renames
 * identifiers and translates text but never adds or drops a delimiter — so a
 * count that differs from the source means one was orphaned or duplicated (e.g.
 * an LLM doubling a backtick while localizing a nested example, or an older MT
 * dropping a trailing `\`), which breaks tokenization silently (the markup parser
 * skips a malformed example). Counting against the source — rather than checking
 * parity — correctly accepts examples with a legitimately odd count, like
 * external examples (`\tag|code\tag|code\`) and docs that mention a literal `\`.
 * Returns the mismatched delimiter's display form, or undefined if both match.
 */
export function mismatchedDelimiter(
    source: string,
    translation: string,
): string | undefined {
    const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
    if (count(source, /\\/g) !== count(translation, /\\/g)) return '\\…\\';
    if (count(source, /`/g) !== count(translation, /`/g)) return '`…`';
    return undefined;
}

/**
 * Whether `code` ends inside an unterminated text literal — e.g. a localized
 * identifier that picked up an apostrophe written as `'` (a string delimiter),
 * leaving `…'brien: 5` open. This swallows the rest of a doc when the example is
 * re-embedded, and unlike a dropped `\`/`` ` `` it doesn't change those counts, so
 * `mismatchedDelimiter` can't see it. Tracks text-literal nesting (a `\…\` inside a
 * literal is an embedded expression, not a close) and the `¶…¶` doc rule, both
 * mirroring `splitMarkupAndCode`; balanced literals (including interpolations)
 * return false.
 */
export function hasUnclosedText(code: string): boolean {
    let close: string | undefined;
    let inInterp = false;
    let inDoc = false;
    for (const c of code) {
        if (close !== undefined) {
            if (!inInterp && c === close) close = undefined;
            else if (c === '\\') inInterp = !inInterp;
            continue;
        }
        // A `¶…¶` doc inside an example is prose, so an apostrophe in it is an
        // apostrophe, not a delimiter — the same reason this function looks only
        // inside code in the first place. Without this, every English doc example
        // with a possessive ("I'm documentation") reads as an unclosed literal.
        if (c === DOCS_SYMBOL) inDoc = !inDoc;
        else if (!inDoc && TextCloseByTextOpen[c] !== undefined)
            close = TextCloseByTextOpen[c];
    }
    return close !== undefined;
}

/**
 * Whether any `\code\` segment of this markup ends inside an open text literal.
 *
 * An apostrophe is a text delimiter only in *code* — in prose it's just an
 * apostrophe, so checking a whole string rejects every French, Italian, or
 * possessive-English sentence a translator writes with an ASCII `'`.
 *
 * External examples are skipped: `\py|print('less')\` is Python, where `'` is
 * that language's delimiter and closes nothing of ours. The `xx|` tag is the
 * same shape `isNonProgram` recognizes in `docExamples.ts` (inlined rather than
 * imported, since this module reaches the app bundle through
 * `db/projects/translationGuards.ts` and pulling in the doc parser would bloat
 * it).
 */
export function unclosedInCode(text: string): boolean {
    return splitMarkupAndCode(text).some(
        (segment) =>
            segment.kind === 'code' &&
            !/^[a-z]{2,3}\s*\|/.test(segment.text.replace(/^\\/, '').trim()) &&
            hasUnclosedText(segment.text),
    );
}

export const ConceptPattern = new RegExp(ConceptRegExPattern, 'ug');
export const MentionPattern = new RegExp(MentionRegEx, 'ug');

/** Delimiters for a masked concept link. Rare enough in prose that a
 *  translation is unlikely to contain them already, and visibly not a word, so
 *  a model leaves them alone rather than trying to render them. */
const LinkMaskOpen = '⟦';
const LinkMaskClose = '⟧';
/**
 * Recognize a placeholder the translation may have roughened up.
 *
 * A model rewriting a sentence into another script does not always hand the
 * placeholder back exactly: it can transliterate the digit into the target
 * script's numerals (`⟦೦⟧` in Kannada), pad it with spaces, or swap the
 * brackets for a look-alike. `\d` under `/u` matches only ASCII 0-9, so any of
 * those left the placeholder unmatched — the link was then dropped, or the raw
 * placeholder shipped into the locale file (seven of them are sitting in
 * gu-IN's tutorial). Only the unusual bracket forms are accepted: ASCII `[…]`
 * appears in real markup (`$value[true|false]`) and must never be eaten.
 */
const LinkMaskPattern = /[⟦〚【]\s*(\p{Nd}+)\s*[⟧〛】]/gu;

/** ASCII value of a Unicode decimal digit run. Decimal digits come in aligned
 *  blocks of ten, so walking down to the block's zero gives the value. */
function digitsToAscii(digits: string): string {
    let out = '';
    for (const character of digits) {
        const code = character.codePointAt(0) ?? 0;
        let zero = code;
        while (
            code - zero < 9 &&
            /\p{Nd}/u.test(String.fromCodePoint(zero - 1))
        )
            zero--;
        out += String(code - zero);
    }
    return out;
}

/** Whether any placeholder survived restoration — a restore that silently
 *  failed. Shipping one puts `⟦0⟧` in front of a reader, so the caller treats
 *  it as a failed translation rather than trusting the text. */
export function hasResidualLinkMask(text: string): boolean {
    return new RegExp(LinkMaskPattern.source, 'u').test(text);
}

/**
 * Replace every `@Concept` link with an indexed placeholder, returning the
 * masked text and the links in order.
 *
 * The system prompt already tells the model to keep `@Concept` verbatim, in
 * about as strong terms as English allows — and it translates them anyway
 * (`@Program` → `@Програм`). Instruction isn't enforcement, so this makes the
 * identifier untranslatable instead of asking nicely, the way
 * `splitMarkupAndCode` already does for `\code\` and Google's
 * `translate="no"` wrapping does for both.
 *
 * Masking in place, rather than splitting links out as their own segments,
 * keeps the sentence whole: a translator needs the link where it stands to
 * inflect the words around it. The index travels with the placeholder, so
 * grammar that reorders the sentence restores correctly anyway.
 */
export function protectConceptLinks(text: string): {
    masked: string;
    links: string[];
} {
    const links: string[] = [];
    const masked = text.replace(ConceptPattern, (link) => {
        links.push(link);
        return `${LinkMaskOpen}${links.length - 1}${LinkMaskClose}`;
    });
    return { masked, links };
}

/**
 * Tidy the horizontal whitespace a model leaves around a placeholder.
 *
 * A masked link is a foreign object in the sentence, and models pad it — `वापरते
 *  ⟦0⟧  वेगवेगळ्या`, `⟦1⟧ .` — which restores to double spaces and a floating
 * period. Only spaces and tabs are touched, never newlines (a link can end a
 * line), and only `.`/`,` lose a preceding space: French requires one before
 * `;:!?`, so those are left exactly as the translator wrote them.
 */
function tidyAroundLinks(text: string): string {
    // Non-capturing, and rewritten from the whole match: `ConceptRegExPattern`
    // has capture groups of its own, so positional groups here would be its.
    const link = `(?:${ConceptRegExPattern})`;
    return text
        .replace(new RegExp(`[^\\S\\n]{2,}${link}`, 'gu'), (match) =>
            match.replace(/^[^\S\n]+/u, ' '),
        )
        .replace(new RegExp(`${link}[^\\S\\n]{2,}`, 'gu'), (match) =>
            match.replace(/[^\S\n]+$/u, ' '),
        )
        .replace(new RegExp(`${link}[^\\S\\n]+[.,]`, 'gu'), (match) =>
            match.replace(/[^\S\n]+(?=[.,]$)/u, ''),
        );
}

/** Put the links back where their placeholders ended up, and tidy the spacing
 *  the model left around them. A placeholder the translation dropped simply
 *  doesn't appear; `mismatchedConceptLinks` is what notices and refuses the
 *  string. */
export function restoreConceptLinks(masked: string, links: string[]): string {
    if (links.length === 0) return masked;
    return tidyAroundLinks(
        masked.replace(LinkMaskPattern, (placeholder, index: string) => {
            const link = links[Number(digitsToAscii(index))];
            return link ?? placeholder;
        }),
    );
}

/**
 * The first `@Concept` link whose presence differs between source and
 * translation, or undefined when they carry the same ones.
 *
 * The counterpart to `mismatchedDelimiter`, and used the same way: a
 * translation that renamed or dropped a link is broken output rather than a
 * stylistic choice, so the caller keeps the source unwritten instead of
 * shipping a link that resolves to nothing. Compares multisets, so a repeated
 * link has to stay repeated.
 */
export function mismatchedConceptLinks(
    source: string,
    translation: string,
): string | undefined {
    const tally = (text: string) => {
        const counts = new Map<string, number>();
        for (const [link] of text.matchAll(ConceptPattern))
            counts.set(link, (counts.get(link) ?? 0) + 1);
        return counts;
    };
    const before = tally(source);
    const after = tally(translation);
    for (const [link, count] of before)
        if (after.get(link) !== count) return link;
    for (const [link] of after) if (!before.has(link)) return link;
    return undefined;
}

/**
 * A web link in Wordplay markup: `<label@url>`.
 *
 * The label is split at the **first** `@`, not the last: `<Email us@mailto:hi@x.dev>`
 * is a real shape (see the bare-email rule in the markup tokenizer), and a
 * greedy label would take `mailto:hi` with it and leave `x.dev` as the target.
 */
const WebLinkPattern = /<([^<>@]*)@([^<>\s]+)>/gu;

/** Wordplay's own issue links, which `scripts/updates.ts` generates from a
 *  `(#1234)` citation. Both halves are the issue number. */
const IssueLinkPattern =
    /^https:\/\/github\.com\/wordplaydev\/wordplay\/issues\/\d+$/;

/** A target that is nothing but a placeholder, i.e. one an earlier pass already
 *  masked. Masking it again would bury the placeholder inside another. */
const MaskedTarget = new RegExp(`^(?:${LinkMaskPattern.source})$`, 'u');

/**
 * Mask what a translator must not touch inside a web link, appending to the
 * same placeholder list `protectConceptLinks` fills so one restore pass puts
 * everything back.
 *
 * `ConceptRegExPattern` deliberately refuses an `@` followed by `http://`,
 * `https://`, or `mailto:`, so a web link's target was the one construct
 * reaching the model unprotected — and nothing checked it came back. A URL is
 * not prose in any language, and a model rewriting a sentence into another
 * script will happily rewrite one.
 *
 * The **label** stays visible, because it is prose: "About" should become
 * "Acerca de". The exception is an issue link, which is masked whole — its
 * label is the issue number, so there is nothing in it to translate, and a
 * model that transliterates a masked digit into Kannada numerals (see
 * `LinkMaskPattern`) will do the same to a bare one.
 */
function maskLinkTargets(text: string, links: string[]): string {
    return text.replace(
        WebLinkPattern,
        (whole, label: string, url: string): string => {
            if (MaskedTarget.test(url)) return whole;
            if (IssueLinkPattern.test(url) && /^\d+$/.test(label)) {
                links.push(whole);
                return `${LinkMaskOpen}${links.length - 1}${LinkMaskClose}`;
            }
            links.push(url);
            return `<${label}@${LinkMaskOpen}${links.length - 1}${LinkMaskClose}>`;
        },
    );
}

/**
 * Protect both kinds of link a markup string can carry: `@Concept` references
 * and `<label@url>` web links. Restored by `restoreConceptLinks`, which sees one
 * placeholder list and doesn't care which kind filled each slot.
 */
export function protectLinks(
    text: string,
    /** Placeholders already issued, so a caller masking more than links can
     *  keep one numbering across everything it masks. */
    links: string[] = [],
): {
    masked: string;
    links: string[];
} {
    // Targets first. `ConceptPattern` is the raw pattern, without the
    // email-boundary rule the tokenizer applies, so it masks the `@x.dev` out of
    // the middle of `<Email us@mailto:hi@x.dev>` — masking the whole target
    // first puts that `@` out of its reach.
    let masked = maskLinkTargets(text, links);
    masked = masked.replace(ConceptPattern, (link) => {
        // A Wordplay name may be almost any non-reserved character, so a masked
        // target lexes as one and `@⟦0⟧` looks exactly like a concept link. A
        // real reference never contains the mask delimiter.
        if (link.includes(LinkMaskOpen)) return link;
        links.push(link);
        return `${LinkMaskOpen}${links.length - 1}${LinkMaskClose}`;
    });
    // Again, for a link whose *label* held a concept reference: its `@` kept the
    // link from matching the first time, and masking the reference removed it.
    return { masked: maskLinkTargets(masked, links), links };
}

/**
 * The first web link target whose presence differs between source and
 * translation, or undefined when they carry the same ones.
 *
 * The counterpart to `mismatchedConceptLinks` for the other kind of link, and
 * needed for the same reason: a translation that dropped a link, invented one,
 * or rewrote a URL is broken output rather than a stylistic choice. Targets are
 * compared and labels are not, since translating the label is the whole point.
 */
export function mismatchedWebLinks(
    source: string,
    translation: string,
): string | undefined {
    const tally = (text: string) => {
        const counts = new Map<string, number>();
        // Neither of the pattern's groups is optional.
        for (const [, , url] of text.matchAll(WebLinkPattern)) {
            const target = must(url, 'a web link target');
            counts.set(target, (counts.get(target) ?? 0) + 1);
        }
        return counts;
    };
    const before = tally(source);
    const after = tally(translation);
    for (const [url, count] of before) if (after.get(url) !== count) return url;
    for (const [url] of after) if (!before.has(url)) return url;
    return undefined;
}

/** Every web link target in some text, in order. */
function linkTargets(text: string): string[] {
    return Array.from(text.matchAll(WebLinkPattern), (match) =>
        must(match[2], 'a web link target'),
    );
}

/** The items of `from` left over after removing one of each in `remove`, in order. */
function without(from: string[], remove: string[]): string[] {
    const pending = [...remove];
    return from.filter((item) => {
        const index = pending.indexOf(item);
        if (index < 0) return true;
        pending.splice(index, 1);
        return false;
    });
}

/** A `<…>` with no `@`: a web link whose `@` and part of its target were lost. */
const MangledLinkPattern = /<([^<>@\n]+)>/gu;

/**
 * Put back the web link targets a translation broke, using its source's.
 *
 * Two kinds of damage shipped before `protectLinks` masked targets, and both are
 * repaired here because both are mechanical. A translation that lost the `@:` of
 * `<localize@://localize>` left `<localize//localize>`, which renders as literal
 * text; it is recognized by ending in the path of a target the translation is
 * missing, and that match is what pairs it. And a translation that translated a
 * route name (`://rights` became `://droits`) links to a 404; it is repaired by
 * multiset difference, never by position, because a translation may legitimately
 * reorder its links (the about page names two universities in either order).
 *
 * `translation` is a list so a markup array is repaired element by element while
 * its links are pooled across the whole document. Whatever is still mismatched
 * afterwards — a link dropped outright, or one invented — is `unresolved`, for
 * the caller to queue: nothing in the text says where it belongs.
 */
export function restoreLinkTargets(
    source: string,
    translation: readonly string[],
): { text: string[]; repaired: number; unresolved: boolean } {
    let repaired = 0;
    const sourceTargets = linkTargets(source);
    let missing = without(sourceTargets, translation.flatMap(linkTargets));

    // Mangled links, only in prose: a `<` inside an example is code.
    let text = translation.map((element) =>
        splitMarkupAndCode(element)
            .map((segment) =>
                segment.kind === 'code'
                    ? segment.text
                    : segment.text.replace(
                          MangledLinkPattern,
                          (whole, inside: string) => {
                              const target = missing.find((candidate) => {
                                  const path = candidate.replace(
                                      /^(?::\/\/|\/)/,
                                      '',
                                  );
                                  return (
                                      path.length > 0 && inside.endsWith(path)
                                  );
                              });
                              if (target === undefined) return whole;
                              const path = target.replace(/^(?::\/\/|\/)/, '');
                              const label = inside
                                  .slice(0, inside.length - path.length)
                                  .replace(/[@:/]+$/, '')
                                  .trimEnd();
                              if (label === '') return whole;
                              missing = without(missing, [target]);
                              repaired++;
                              return `<${label}@${target}>`;
                          },
                      ),
            )
            .join(''),
    );

    // Rewritten targets, paired in order with the targets the translation lacks.
    missing = without(sourceTargets, text.flatMap(linkTargets));
    let extra = without(text.flatMap(linkTargets), sourceTargets);
    if (extra.length > 0 && extra.length === missing.length) {
        text = text.map((element) =>
            element.replace(
                WebLinkPattern,
                (whole, label: string, url: string) => {
                    const index = extra.indexOf(url);
                    if (index < 0) return whole;
                    const replacement = must(missing[index], 'a paired target');
                    extra = extra.filter((_, i) => i !== index);
                    missing = missing.filter((_, i) => i !== index);
                    repaired++;
                    return `<${label}@${replacement}>`;
                },
            ),
        );
    }

    return {
        text,
        repaired,
        unresolved: mismatchedWebLinks(source, text.join('\n\n')) !== undefined,
    };
}

/**
 * Take a string with zero or more concept links, find the corresponding ones in the after string,
 * and replace them with the original links.
 */
export function restoreReferences(
    before: string,
    after: string,
    pattern: RegExp,
): string {
    // Find all concept links in the before string.
    const beforeConcepts = Array.from(before.matchAll(pattern)).map(
        (s) => s[0],
    );
    // Didn't find any? Return the translated string.
    if (beforeConcepts.length === 0) return after;

    // Replace the concept links in the after string.
    const afterConceptLinks = Array.from(after.matchAll(pattern));
    // Didn't find any? That's not good. Return the translated string.
    if (afterConceptLinks === null) return after;

    // The links the translation actually lost, in source order — the only ones
    // that can need restoring. Drawing from the whole source list instead paired
    // an unrecognized link with whatever happened to come first: a doc whose
    // example localized `@Phrase` to the locale's own name had that name
    // rewritten to `@Doc`, the first link in the source, giving three `@Doc`
    // where the source had two. `mismatchedConceptLinks` then refused the string
    // and it re-queued on every run, forever.
    const afterTally = new Map<string, number>();
    for (const [text] of afterConceptLinks)
        afterTally.set(text, (afterTally.get(text) ?? 0) + 1);
    const missing = beforeConcepts.filter((link) => {
        const remaining = afterTally.get(link) ?? 0;
        if (remaining === 0) return true;
        afterTally.set(link, remaining - 1);
        return false;
    });
    const beforeSet = new Set(beforeConcepts);

    // Restore all concepts in the after string.
    const mapping = new Map<string, string>();
    for (const link of afterConceptLinks) {
        // Get the matching text and index.
        const afterText = must(link[0], 'a concept link');

        // Is the text in the list of before concepts? Assume it was preserved and keep it.
        if (beforeSet.has(afterText)) continue;

        // Otherwise take the next link the translation dropped, assuming order
        // was preserved (which it is not always, as grammar can reverse things).
        const beforeText = missing.shift() ?? mapping.get(afterText);

        // No before text or text is the same? Just keep it the same.
        if (beforeText === undefined || beforeText === afterText) continue;

        // Remember the mapping we found, so we can do a bulk search and replace after.
        mapping.set(beforeText, afterText);
    }

    for (const [beforeText, afterText] of mapping.entries()) {
        after = after.replaceAll(afterText, beforeText);
    }

    // If there are any dangling concepts that are a concept symbol followed by a non-letter, remove it.
    // Never the `@` of an in-app link target (`<label@://route>`), whose `:` is not a letter:
    // stripping it is what shipped `<localize//localize>` in every locale.
    after = after.replace(/@(?!:\/\/)\P{Letter}/gu, '');

    return after;
}

/** A whole markup string with its examples and links masked, ready to be
 *  translated as one unit. */
export type MaskedMarkup = {
    /** The text the model sees, with every example and link as `⟦n⟧`. */
    masked: string;
    /** What each placeholder stands for, by index. */
    slots: string[];
    /** The indices of `slots` that are `\…\` examples rather than links. */
    code: ReadonlySet<number>;
    /** Whether any prose is left to translate once the masks are in. */
    prose: boolean;
};

/**
 * Mask a markup string's examples as well as its links, so the prose around an
 * example reaches the model as one sentence rather than as the pieces between
 * examples.
 *
 * Translating those pieces one at a time handed the model fragments like
 * `" is not "` and `"; "` with nothing around them, and a verb-final language
 * can't place a negation without its clause: ja-JP came back saying ⊥ is ⊤.
 * Examples share the links' numbering and brackets, so every existing guard
 * against a mangled placeholder covers them too, and a dropped or duplicated
 * example changes the `\` count that `mismatchedDelimiter` compares.
 */
export function protectMarkupUnit(text: string): MaskedMarkup {
    const slots: string[] = [];
    const code = new Set<number>();
    let masked = '';
    let prose = false;
    for (const segment of splitMarkupAndCode(text)) {
        if (segment.kind === 'code') {
            code.add(slots.length);
            slots.push(segment.text);
            masked += `${LinkMaskOpen}${slots.length - 1}${LinkMaskClose}`;
        } else {
            if (segment.text.trim().length > 0) prose = true;
            masked += protectLinks(segment.text, slots).masked;
        }
    }
    return { masked, slots, code, prose };
}

/** A placeholder after `restoreConceptLinks` has canonicalized it. */
const CanonicalMask = `${LinkMaskOpen}\\d+${LinkMaskClose}`;

/** `tidyAroundLinks`, for the example placeholders that remain once links are
 *  back: collapse the padding a model leaves around them, and let only `.`/`,`
 *  lose a preceding space. */
function tidyAroundPlaceholders(text: string): string {
    return text
        .replace(new RegExp(`[^\\S\\n]{2,}(?=${CanonicalMask})`, 'gu'), ' ')
        .replace(new RegExp(`(?<=${CanonicalMask})[^\\S\\n]{2,}`, 'gu'), ' ')
        .replace(
            new RegExp(`(?<=${CanonicalMask})[^\\S\\n]+(?=[.,])`, 'gu'),
            '',
        );
}

/**
 * Undo `protectMarkupUnit` on a translation: links go back verbatim and each
 * example becomes whatever `codeFor` says (its localized form, or itself).
 *
 * Links are restored first, and that pass also rewrites a roughened example
 * placeholder (`⟦ ೦ ⟧`) to canonical form, so tidying happens before any code
 * is present and can never touch whitespace inside an example. A placeholder
 * whose index names nothing is left as it came, for `hasResidualLinkMask`.
 */
export function restoreMarkupUnit(
    translated: string,
    unit: MaskedMarkup,
    codeFor: (code: string) => string,
): string {
    const canonical = restoreConceptLinks(
        translated,
        unit.slots.map((slot, index) =>
            unit.code.has(index)
                ? `${LinkMaskOpen}${index}${LinkMaskClose}`
                : slot,
        ),
    );
    return tidyAroundPlaceholders(canonical).replace(
        new RegExp(`${LinkMaskOpen}(\\d+)${LinkMaskClose}`, 'gu'),
        (placeholder, index: string) => {
            const at = Number(index);
            const slot = unit.slots[at];
            return unit.code.has(at) && slot !== undefined
                ? codeFor(slot)
                : placeholder;
        },
    );
}

/**
 * The first example a restored translation lost, if any. A model that writes one
 * example's placeholder twice and drops another's leaves the `\` count unchanged,
 * so `mismatchedDelimiter` can't see it; twelve locales shipped `\min\` twice and
 * no `\max\` this way, all in languages that move an example ahead of what it
 * illustrates. Compares what came back against what each placeholder stood for,
 * after `codeFor` (localization) as `restoreMarkupUnit` applied it.
 */
export function mismatchedExamples(
    unit: MaskedMarkup,
    restored: string,
    codeFor: (code: string) => string,
): string | undefined {
    const returned = new Map<string, number>();
    for (const segment of splitMarkupAndCode(restored))
        if (segment.kind === 'code')
            returned.set(segment.text, (returned.get(segment.text) ?? 0) + 1);
    for (const index of unit.code) {
        const slot = unit.slots[index];
        if (slot === undefined) continue;
        const expected = codeFor(slot);
        const left = returned.get(expected) ?? 0;
        if (left === 0) return slot;
        returned.set(expected, left - 1);
    }
    return undefined;
}
