import type {
    InsertContext,
    ReplaceContext,
} from '#edit/revision/EditContext.ts';
import { allDefined } from '#util/nullable.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type { NodeDescriptor } from '#locale/NodeTexts.ts';
import { BULLET_SYMBOL, MACHINE_TRANSLATED_SYMBOL } from '#parser/Symbols.ts';
import type { FontWeight } from '#basis/faces/Fonts.ts';
import { Purpose } from '#concepts/Purpose.ts';
import type Locales from '#locale/Locales.ts';
import type { LocaleTextsAccessor, TemplateInput } from '#locale/Locales.ts';
import Characters from '../lore/BasisCharacters';
import type { FormattedText } from '#output/Output/Phrase.ts';
import Spaces from '#parser/Spaces.ts';
import getPreferredSpaces from '#parser/getPreferredSpaces.ts';
import { toMarkup } from '#parser/toMarkup.ts';
import ConceptLink, {
    CharacterName,
    CodepointName,
} from '#nodes/ConceptLink.ts';
import Content from '#nodes/Content.ts';
import Example from '#nodes/Example.ts';
import Node, {
    list,
    node,
    type Grammar,
    type Replacement,
} from '#nodes/Node.ts';
import Paragraph, { type Segment } from '#nodes/Paragraph.ts';
import { Sym } from '#nodes/Sym.ts';
import Token from '#nodes/Token.ts';
import WebLink from '#nodes/WebLink.ts';
import Words from '#nodes/Words.ts';
import type Language from '#nodes/Language.ts';

export type MarkupMetadata = {
    unwritten: boolean;
    machineTranslated: boolean;
    /** The language a doc chosen from a multilingual group is written in, which
     *  may not be the reader's; a view tags its rendering with it (#111). */
    language?: Language | undefined;
    /** The language of each top-level segment, when formatted text in several
     *  languages was joined (`\`hi\`/en + \`hola\`/es`); keyed by segment
     *  identity, which `concat` and `asLine` preserve. */
    segmentLanguages?: ReadonlyMap<Segment, Language> | undefined;
};

/**
 * Where a concretized markup came from: the locale accessor whose template produced it, and
 * the inputs it was concretized with. This is what lets the localization editor offer a
 * conflict explanation for editing — it names the key to save under, and re-concretizes an
 * override with the same runtime values so the message still reads like itself.
 *
 * Only {@link Markup.concretize} sets it, and only from the accessor form of
 * {@link Locales.concretize}: text a creator wrote has no locale path, and neither does a
 * *fragment* of a template (a first sentence, a single paragraph), which must never claim to
 * be the template — saving it would overwrite the whole string with part of itself.
 */
export type MarkupSource = {
    accessor: LocaleTextsAccessor;
    inputs: Record<string, TemplateInput>;
};

/**
 * To refer to an input, use a $, followed by the number of the input desired,
 * starting from 1.
 *
 *      "Hello, my name is $1"
 */
export default class Markup extends Content {
    readonly paragraphs: Paragraph[];
    readonly spaces: Spaces | undefined;
    readonly metadata: MarkupMetadata | undefined;
    readonly source: MarkupSource | undefined;

    constructor(
        content: Paragraph[],
        spaces: Spaces | undefined = undefined,
        metadata: MarkupMetadata | undefined = undefined,
        source: MarkupSource | undefined = undefined,
    ) {
        super();

        this.paragraphs = content;
        this.spaces = spaces;
        this.metadata = metadata;
        this.source = source;

        this.computeChildren();
    }

    /**
     * Markup built from nodes rather than parsed from text, with the spaces parsing
     * would have given it. A markup with no spaces renders as an error rather than
     * as text, which is what a menu's new formatted text or doc did on stage.
     */
    static withPreferredSpaces(content: Paragraph[]) {
        const markup = new Markup(content);
        return new Markup(content, getPreferredSpaces(markup));
    }

    static words(text: string) {
        const [markup] = toMarkup(text);
        return markup;
    }

    /** Markup placeholder text, plus markup linking to each available custom
     *  character. These replace an empty markup placeholder (e.g. inside a
     *  formatted translation), so each must be a Markup to apply. We build them
     *  with Markup.words so they carry spaces — markup with no spaces can't be
     *  rendered as output (it shows "unable to render markup without spaces"). */
    static getPossibilities(
        locales: Locales,
        characters: string[] | undefined,
    ): Markup[] {
        return [
            Markup.words(
                locales.getMultilingualText((l) => l.node.Markup.name),
            ),
            ...(characters?.map((name) => Markup.words(`@${name}`)) ?? []),
        ];
    }

    static getPossibleReplacements({ locales, characters }: ReplaceContext) {
        return Markup.getPossibilities(locales, characters);
    }

    static getPossibleInsertions({ locales, characters }: InsertContext) {
        return Markup.getPossibilities(locales, characters);
    }

    getDescriptor(): NodeDescriptor {
        return 'Markup';
    }

    getGrammar(): Grammar {
        return [
            {
                name: 'paragraphs',
                kind: list(true, node(Paragraph)),
                label: () => (l) => l.node.Markup.label.paragraphs,
                newline: true,
                double: true,
            },
        ];
    }

    clone(replace?: Replacement) {
        return this.cloned(
            new Markup(
                this.replaceChild('paragraphs', this.paragraphs, replace),
                this.spaces,
            ),
        );
    }

    getPurpose() {
        return Purpose.Documentation;
    }

    computeConflicts() {
        return [];
    }

    static readonly LocalePath = (l: LocaleText) => l.node.Markup;

    getLocalePath() {
        return Markup.LocalePath;
    }

    getCharacter() {
        return Characters.Markup;
    }

    getDescriptionInputs() {
        return {
            count: this.paragraphs.length,
        };
    }

    getExamples(): Example[] {
        return this.paragraphs
            .map((p) => p.segments.filter((e) => e instanceof Example))
            .flat();
    }

    getNodeSegments() {
        return this.paragraphs
            .map((p) => p.segments.filter((e) => e instanceof Node))
            .flat();
    }

    /** Note the arity: `Content.concretize` takes a third `replacements` argument, so a
     *  source can't ride along here. A caller that has one applies it with `withSource`. */
    concretize(
        locales: Locales,
        inputs: Record<string, TemplateInput>,
    ): Markup | undefined {
        // Create an empty list of replacements which we'll recursively fill and then update space with.
        const replacements: [Node, Node][] = [];
        const concrete = this.paragraphs.map((p) =>
            p.concretize(locales, inputs, replacements),
        );

        let newSpaces = this.spaces;
        for (const [original, replacement] of replacements)
            newSpaces = newSpaces?.withReplacement(original, replacement);

        // Markup inputs splice in foreign tokens (see Mention.concretize);
        // merge their spaces so the spliced words keep their spacing.
        for (const input of Object.values(inputs))
            if (input instanceof Markup && input.spaces)
                newSpaces = newSpaces?.withSpaces(input.spaces);

        // Remap the first token of all replaced nodes with the first token of the replacement.
        return !allDefined(concrete)
            ? undefined
            : new Markup(
                  concrete,
                  newSpaces,
                  undefined,
                  // Keep the source we already had, which is what carries a doc's origin
                  // through Docs.getMarkup's input-free concretize.
                  this.source,
              );
    }

    /**
     * This markup with `map` applied to the text of every prose token, leaving
     * everything that isn't prose alone: URLs, `@concept` links, `\example\`
     * code, `$mention` template keys, and the `*`/`_` format delimiters, all of
     * which are identifiers or syntax rather than words. This is the same
     * boundary the locale tooling's protect.ts draws around translatable text.
     *
     * Unchanged tokens are kept by identity, and changed ones are remapped in
     * spaces, because whitespace lives in the Spaces map keyed by token object
     * rather than in the token text — a rebuilt markup that drops those keys
     * renders every word run together.
     */
    withMappedWords(map: (text: string) => string): Markup {
        const replacements: [Node, Node][] = [];
        const paragraphs = this.paragraphs.map(
            (paragraph) =>
                new Paragraph(
                    mapWordsInSegments(paragraph.segments, map, replacements),
                ),
        );
        let spaces = this.spaces;
        for (const [original, replacement] of replacements)
            spaces = spaces?.withReplacement(original, replacement);
        return new Markup(paragraphs, spaces, this.metadata, this.source);
    }

    /**
     * Returns the text of every Words token in this markup, in document order.
     * Used to build the searchable text index for concept documentation.
     */
    getWordsTexts(): string[] {
        return this.paragraphs
            .map((p) => p.nodes())
            .flat()
            .filter(
                (n): n is Token =>
                    n instanceof Token &&
                    (n.isSymbol(Sym.Words) || n.isSymbol(Sym.URL)),
            )
            .map((w) => w.getText());
    }

    /**
     * Returns each example program's code as a one-line snippet, in document
     * order. Used to build the searchable text index for concept documentation,
     * so creators can find docs by code they saw in an example. Token spacing
     * lives in this markup's spaces (not the tokens), so we render with it —
     * falling back to preferred spaces — then collapse whitespace runs so the
     * snippet fits a single result line. Traverses all descendants rather than
     * using getExamples(), which misses inline examples nested inside Words.
     */
    getExampleTexts(): string[] {
        return this.nodes()
            .filter((n): n is Example => n instanceof Example)
            .map((example) =>
                example.program
                    .toWordplay(
                        this.spaces ?? getPreferredSpaces(example.program),
                    )
                    .replace(/\s+/g, ' ')
                    .trim(),
            );
    }

    asFirstParagraph() {
        return new Markup(this.paragraphs.slice(0, 1), this.spaces);
    }

    /**
     * Returns the smallest leading fragment of this markup — the first sentence
     * of the first paragraph (or first bullet, if bulleted) — as a plain-text
     * Markup, suitable for a short description hint. Returns undefined if there's
     * no text.
     */
    getFirstSentence(locales: Locales): Markup | undefined {
        const prose = this.getFirstProse();
        return prose === undefined
            ? undefined
            : Markup.firstSentence(prose, locales);
    }

    /**
     * The plain prose of the first paragraph (or first bullet, if bulleted),
     * which is what a project's card keeps of its description: a reader's own
     * locale decides where its first sentence ends.
     */
    getFirstProse(): string | undefined {
        const first = this.paragraphs[0];
        if (first === undefined) return undefined;

        // Don't run a sentence across bullets: use the first bullet if bulleted.
        const paragraph = first.isBulleted() ? first.getBullets()[0] : first;
        if (paragraph === undefined) return undefined;

        // AST-derived prose: only the Words content tokens (so markup delimiters
        // are excluded — the segmenter is not markup-aware), but with their
        // original inter-token spacing restored from this markup's spaces. Plain
        // toText() drops that spacing, which would run sentences together
        // ("One.Two.Three") and defeat sentence segmentation. Any leading bullet
        // symbol is removed.
        let prose = this.getParagraphProse(paragraph);
        if (prose.startsWith(BULLET_SYMBOL))
            prose = prose.slice(BULLET_SYMBOL.length).trim();
        return prose.length === 0 ? undefined : prose;
    }

    /** The first sentence of plain prose, as markup to render. */
    static firstSentence(prose: string, locales: Locales): Markup | undefined {
        // Locale-aware ICU sentence segmentation on plain prose only.
        const segmenter = new Intl.Segmenter(locales.getLocaleString(), {
            granularity: 'sentence',
        });
        const text = (
            segmenter.segment(prose)[Symbol.iterator]().next().value?.segment ??
            prose
        ).trim();
        if (text.length === 0) return undefined;

        // Re-wrap the plain prose as Markup so it carries the Spaces the renderer
        // needs. The prose is already de-marked-up, so this is effectively a
        // single plain paragraph.
        return Markup.words(text);
    }

    /**
     * Reconstructs a paragraph's plain prose: the text of its Words tokens, in
     * order, separated by a single space wherever the original markup had any
     * whitespace between them. Whitespace lives in this markup's spaces rather
     * than the token text, so plain toText() would run the words together.
     */
    private getParagraphProse(paragraph: Paragraph): string {
        const words = paragraph
            .nodes()
            .filter(
                (n): n is Token =>
                    n instanceof Token &&
                    (n.isSymbol(Sym.Words) || n.isSymbol(Sym.URL)),
            );
        let prose = '';
        for (const word of words) {
            const space = this.spaces ? this.spaces.getSpace(word) : ' ';
            if (prose.length > 0 && space.length > 0) prose += ' ';
            prose += word.getText();
        }
        return prose.trim();
    }

    toText() {
        let text = this.paragraphs.map((p) => p.toText()).join('\n\n');

        if (this.metadata?.machineTranslated)
            return `${text} ${MACHINE_TRANSLATED_SYMBOL}`;
        else return text;
    }

    /** Returns a sequence of text with formats applied, and null representing paragraph breaks. */
    getFormats() {
        // Enumerate all of the word tokens and identify the Words formats that contain them, generating a list of formatted text.
        const formats: FormattedText[] = [];
        const words: Words[] = [];
        for (const node of this.traverseTopDownWithEnterAndExit()) {
            const italic = words.some((word) => word.getFormat() === 'italic');
            const weight =
                words
                    .map((word) => word.getWeight())
                    .filter((word): word is FontWeight => word !== undefined)
                    .at(-1) ?? 400;
            if (node instanceof Words) {
                if (words[0] === node) words.shift();
                else words.unshift(node);
            } else if (node instanceof Token) {
                if (node.isSymbol(Sym.Words) || node.isSymbol(Sym.URL)) {
                    formats.push({ text: node.getText(), italic, weight });
                } else if (node.isSymbol(Sym.Concept)) {
                    const match = ConceptLink.parse(node.getText().slice(1));
                    if (match instanceof CodepointName)
                        formats.push({
                            text: match.codepoint,
                            italic,
                            weight,
                        });
                    else if (match instanceof CharacterName)
                        formats.push({ text: node.getText(), italic, weight });
                }
            }
        }
        return formats;
    }

    asLine() {
        return new Markup(
            [new Paragraph(this.paragraphs.map((p) => p.segments).flat())],
            this.spaces,
        );
    }

    getRepresentativeText() {
        return this.nodes()
            .filter(
                (n): n is Token => n instanceof Token && n.isSymbol(Sym.Words),
            )[0]
            ?.getText();
    }

    append(markups: (Markup | Token)[]): Markup {
        let segments: Segment[] = [];
        const tokens: Token[] = [];
        let spaces: Spaces | undefined = this.spaces;
        for (const markup of [this, ...markups]) {
            if (markup instanceof Markup) {
                const markupSegments = markup.paragraphs
                    .map((p) => p.segments)
                    .flat();
                segments = [...segments, ...markupSegments];
                if (markup.spaces) {
                    spaces = spaces
                        ? spaces.withSpaces(markup.spaces)
                        : markup.spaces
                          ? markup.spaces
                          : undefined;
                }
            } else if (markup instanceof Token) {
                segments.push(markup);
                tokens.push(markup);
            }
        }

        return new Markup([new Paragraph(segments)], spaces);
    }

    /** Concatenate two markups, preserving paragraph structure. The seam — this
     *  markup's last paragraph and the other's first — is merged into one, so
     *  joining two single-paragraph markups stays single-paragraph, while any
     *  internal paragraph breaks on either side are kept. Unlike `append`, which
     *  flattens everything into one paragraph. */
    concat(other: Markup): Markup {
        const spaces = this.spaces
            ? other.spaces
                ? this.spaces.withSpaces(other.spaces)
                : this.spaces
            : other.spaces;
        const lastParagraph = this.paragraphs[this.paragraphs.length - 1];
        const firstParagraph = other.paragraphs[0];
        if (lastParagraph === undefined)
            return new Markup(other.paragraphs, spaces);
        if (firstParagraph === undefined)
            return new Markup(this.paragraphs, spaces);
        const merged = new Paragraph([
            ...lastParagraph.segments,
            ...firstParagraph.segments,
        ]);
        return new Markup(
            [
                ...this.paragraphs.slice(0, -1),
                merged,
                ...other.paragraphs.slice(1),
            ],
            spaces,
        );
    }

    /** The plain text content, with no formatting, paragraph breaks, or
     *  machine-translation marker — for programmatic queries (length/has/…).
     *  Unlike `toText`, which joins paragraphs with blank lines and appends the
     *  machine-translation marker for display. */
    getPlainText(): string {
        return this.paragraphs.map((p) => p.toText()).join('');
    }

    withMetadata(metadata: MarkupMetadata) {
        return new Markup(this.paragraphs, this.spaces, metadata, this.source);
    }

    withLanguage(language: Language | undefined) {
        return this.withMetadata({
            ...(this.metadata ?? {
                unwritten: false,
                machineTranslated: false,
            }),
            language,
        });
    }

    getLanguage(): Language | undefined {
        return this.metadata?.language;
    }

    withSegmentLanguages(
        segmentLanguages: ReadonlyMap<Segment, Language> | undefined,
    ) {
        return this.withMetadata({
            ...(this.metadata ?? {
                unwritten: false,
                machineTranslated: false,
            }),
            segmentLanguages,
        });
    }

    /** Every top-level segment, in order, across paragraphs. */
    getSegments(): Segment[] {
        return this.paragraphs.flatMap((paragraph) => paragraph.segments);
    }

    withSource(source: MarkupSource) {
        return new Markup(this.paragraphs, this.spaces, this.metadata, source);
    }

    isMachineTranslated() {
        return this.metadata?.machineTranslated ?? false;
    }

    toString() {
        return '';
    }
}

/** Map the prose tokens in a segment list, recording what changed so the
 *  caller can remap spaces. Recurses into Words (whose delimiters carry the
 *  formatting) and a WebLink's description (its url is not prose). */
function mapWordsInSegments(
    segments: Segment[],
    map: (text: string) => string,
    replacements: [Node, Node][],
): Segment[] {
    return segments.map((segment) => {
        if (segment instanceof Words)
            return segment.withSegments(
                mapWordsInSegments(segment.segments, map, replacements),
            );
        if (segment instanceof WebLink) {
            const description = mapWordsToken(
                segment.description,
                map,
                replacements,
            );
            return description === segment.description
                ? segment
                : new WebLink(
                      segment.open,
                      description,
                      segment.at,
                      segment.url,
                      segment.close,
                  );
        }
        if (segment instanceof Token)
            return mapWordsToken(segment, map, replacements) ?? segment;
        return segment;
    });
}

/** Map one token's text if it's prose, recording the swap. A URL is not prose:
 *  a path's case is significant. */
function mapWordsToken(
    token: Token | undefined,
    map: (text: string) => string,
    replacements: [Node, Node][],
): Token | undefined {
    if (token === undefined || !token.isSymbol(Sym.Words)) return token;
    const text = map(token.getText());
    if (text === token.getText()) return token;
    const replacement = token.withText(text);
    replacements.push([token, replacement]);
    return replacement;
}
