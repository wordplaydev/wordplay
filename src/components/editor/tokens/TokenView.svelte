<script lang="ts">
    import MenuTrigger from '#components/editor/menu/MenuTrigger.svelte';
    import type { Format } from '#components/editor/nodes/NodeView.svelte';
    import BooleanTokenEditor from '#components/editor/tokens/BooleanTokenEditor.svelte';
    import InputShorthandEditor from '#components/editor/tokens/InputShorthandEditor.svelte';
    import {
        getRoleTypes,
        getTokenCategory,
    } from '#components/editor/tokens/TokenCategories.ts';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import {
        getCaret,
        getCaretTokenSummary,
        getHidden,
        getLocalize,
        getLocalizeTexts,
        getProject,
        getRoot,
    } from '#components/project/Contexts.ts';
    import { locales, words } from '#db/Database.ts';
    import {
        getOperatorKeyword,
        getRenderableKeyword,
    } from '#parser/Keywords.ts';
    import { getCanonicalKeyword } from '#parser/canonicalizeKeywords.ts';
    import Caret from '#edit/caret/Caret.ts';
    import Convert from '#nodes/Convert.ts';
    import Dimension from '#nodes/Dimension.ts';
    import Evaluate from '#nodes/Evaluate.ts';
    import Input from '#nodes/Input.ts';
    import Language from '#nodes/Language.ts';
    import getInputShorthand from '#nodes/inputShorthand.ts';
    import Reference from '#nodes/Reference.ts';
    import Source from '#nodes/Source.ts';
    import { Sym } from '#nodes/Sym.ts';
    import Token from '#nodes/Token.ts';
    import Unit from '#nodes/Unit.ts';
    import WebLink from '#nodes/WebLink.ts';
    import linkHref from '#parser/linkHref.ts';
    import { emojiRuns, withDefaultColorEmoji } from '#unicode/emoji.ts';

    interface TokenProps {
        node: Token;
        format: Format;
        /** When rendering in text mode, TokenView renders the SINGLE merged
         *  element (there is no NodeView wrapper div — see NodeView's text-mode
         *  Token branch). These carry the wrapper's former responsibilities that
         *  NodeView computes for us: highlight classes, aria description, and the
         *  elided/removed state. Absent in blocks mode (NodeView keeps its wrapper). */
        highlight?: string[] | undefined;
        description?: string | null;
        elided?: boolean;
        removed?: boolean;
        kind?: string | undefined;
    }

    let {
        node: givenNode,
        format,
        highlight = undefined,
        description = null,
        elided = false,
        removed = false,
        kind = undefined,
    }: TokenProps = $props();

    // NodeView resolves our `node` through a chain of lazy deriveds up to the
    // Source, so it can transiently read as undefined mid-flush even though the
    // {#if} that rendered us just saw a Token (see the comment on NodeView's
    // wrapper div). Rather than guard all ~40 dereferences below, fall back to the
    // last real token so this render finishes; NodeView re-renders or unmounts us
    // on the next flush anyway.
    let lastNode: Token | undefined = undefined;
    let node = $derived.by(() => {
        const given: Token | undefined = givenNode;
        if (given === undefined) return lastNode ?? givenNode;
        lastNode = given;
        return given;
    });

    let caret = getCaret();
    let project = getProject();

    const rootContext = getRoot();
    let root = $derived(rootContext?.root);

    let localize = getLocalize();
    let localizeTexts = getLocalizeTexts();
    let hidden = getHidden();

    let hide = $derived(node ? $hidden?.has(node) : false);
    let editable = $derived($caret !== undefined && format.editable);

    let context = $derived(
        root === undefined
            ? undefined
            : $project !== undefined
              ? $project.getNodeContext(root.root)
              : undefined,
    );

    // A bare boolean name standing in for ⊤ gets a checkbox, like the ⊤ it replaces. Gated on
    // the token being a name inside a Reference so the vast majority of tokens pay one cached
    // parent lookup and stop; only the implicit form qualifies, since a name that passes an
    // in-scope boolean through is an ordinary reference, not a flag.
    let shorthand = $derived.by(() => {
        if (!format.block || !editable || context === undefined)
            return undefined;
        if (!node.isSymbol(Sym.Name)) return undefined;
        const parent = root?.getParent(node);
        if (!(parent instanceof Reference)) return undefined;
        const found = getInputShorthand(parent, context);
        if (found === undefined || !found.implicit) return undefined;
        const evaluate = root?.getParent(parent);
        return evaluate instanceof Evaluate
            ? { evaluate, bind: found.bind }
            : undefined;
    });

    // See if this is a placeholder that should be rendered differently.
    let placeholder = $derived(
        $project && root && context
            ? node.getPlaceholder(root, context, $locales)
            : undefined,
    );

    // The per-token caret flags, from the Editor's once-per-caret-change summary
    // (see Contexts.CaretTokenSummary): every rendered token subscribes to caret
    // state, so per caret move this must be O(1) identity checks per token — the
    // token-resolution walks run once in the Editor, not once per token. The
    // boolean aliases below only propagate further when a value actually flips.
    const caretSummary = getCaretTokenSummary();
    let caretState = $derived.by(() => {
        const s = $caretSummary;
        if (s === undefined)
            return { isInCaret: false, active: false, added: false };
        const added = s.addedIds?.has(node.id) ?? false;
        if (node.getTextLength() === 0)
            return { isInCaret: false, active: false, added };
        // The caret is "in" this token directly, or at the very start of the
        // following token's space (which visually belongs to this one); "on"
        // (active) directly, or via the prior-token boundary when the token at
        // the caret has preceding space.
        const isInCaret = s.tokenAt === node || s.priorBoundary === node;
        const active =
            s.tokenAt === node ||
            (s.priorBoundary === node && s.priorBoundaryActive);
        return { isInCaret, active, added };
    });
    let isInCaret = $derived(caretState.isInCaret);
    // True if the caret is "on" this token.
    let active = $derived(caretState.active);
    // True if this is the recently added token.
    let added = $derived(caretState.added);

    // Structural bracket pairs that should "pop" in blocks mode. Excludes
    // separators, language tags, and markup tags — they share the delimiter
    // category but aren't structural brackets.
    /**
     * Whether this token is in the version being viewed and not in the current
     * one — code that restoring would bring back (#633). Read off `format` here
     * rather than handed down by NodeView, because in blocks mode the token
     * renders inside a wrapper and styling that wrapper does not always reach
     * the text. One `Map.get` per token, and one falsy property read when no
     * older version is being viewed.
     */
    let returns = $derived(format.diff?.tokens.get(node)?.onlyHere === true);

    let isBracket = $derived(
        node.isSymbol(Sym.EvalOpen) ||
            node.isSymbol(Sym.EvalClose) ||
            node.isSymbol(Sym.SetOpen) ||
            node.isSymbol(Sym.SetClose) ||
            node.isSymbol(Sym.ListOpen) ||
            node.isSymbol(Sym.ListClose) ||
            node.isSymbol(Sym.TableOpen) ||
            node.isSymbol(Sym.TableClose) ||
            node.isSymbol(Sym.TypeOpen) ||
            node.isSymbol(Sym.TypeClose),
    );

    // Nesting depth of this bracket (matching pairs share a depth, counted per
    // delimiter type), cycled across 4 palette colors so nesting is
    // distinguishable. Reuses `context` (already derived above for
    // placeholders/localization) to get the Source, so this adds no extra
    // getSourceOf work; the depth map itself is memoized on the Source and
    // built at most once per edit.
    let bracketDepth = $derived.by(() => {
        if (!isBracket) return undefined;
        const source =
            context?.source ??
            (root?.root instanceof Source ? root.root : undefined);
        return source?.getDelimiterDepths().get(node);
    });
    let bracketDepthClass = $derived(
        bracketDepth === undefined ? '' : `bracket-depth-${bracketDepth % 6}`,
    );

    // In words mode, render a built-in keyword token as its localized word (render-only; the stored
    // source stays the canonical symbol). Skipped while the caret is in the token so editing shows
    // the literal source, and when the locale has no word (falls back to the symbol). See LANGUAGE.md.
    let keywordWord = $derived.by(() => {
        if (!$words || isInCaret) return undefined;
        // Construct keywords resolve by their (unambiguous) Sym type and glyph.
        let id = getRenderableKeyword(node);
        // The `?` glyph is dual-typed (BooleanType + Conditional). Pick the word by the token's role:
        // a `?` under a BooleanType parent is the type ("truth"); otherwise it's the conditional ("then").
        if (
            root &&
            node.isSymbol(Sym.BooleanType) &&
            node.isSymbol(Sym.Conditional)
        )
            id =
                getRoleTypes(
                    node.types,
                    root.getParent(node)?.getDescriptor(),
                )?.[0] === Sym.BooleanType
                    ? 'booleantype'
                    : 'conditional';
        // Operators (& | ~) share Sym types with type unions and markup, so only word them when
        // used as an operator — i.e. the token is the name of a Reference inside a Binary/UnaryEvaluate.
        if (
            id === undefined &&
            root &&
            node.isSymbol(Sym.Operator) &&
            root.getParent(node) instanceof Reference
        )
            id = getOperatorKeyword(node.getText());
        if (id === undefined) return undefined;
        // The primary locale's word only: this renders inside code, where a join of every chosen
        // locale would not be a token the creator could type.
        const word = $locales.getUnannotatedPrimaryText((l) => l.keyword[id]);
        return word.length > 0 ? word : undefined;
    });

    // In symbols mode, render a word-TYPED keyword construct as its canonical glyph (the mirror of
    // keywordWord), so the two display modes are interchangeable regardless of how the source was
    // typed. Role-aware (a shadow-name like `número` keeps its word). No-op for glyph-typed tokens
    // (the glyph isn't a keyword word) and when no keyword index is active.
    let keywordGlyph = $derived.by(() => {
        if ($words || isInCaret || root === undefined) return undefined;
        const index = $project?.getKeywordIndex();
        return index === undefined
            ? undefined
            : getCanonicalKeyword(node, root, index);
    });

    // The token's colour category. A word rendered as its symbol should read as that symbol: a keyword
    // word's own first Sym is always Sym.Name, which would colour `⊤` like a name rather than a boolean.
    // A dual-typed glyph (`?`, `‥`) is coloured by the role its parent gives it; only a token with more
    // than one Sym pays for the parent lookup.
    let roleTypes = $derived.by(() => {
        const types = keywordGlyph?.types ?? node.types;
        if (types.length < 2 || root === undefined) return keywordGlyph?.types;
        return (
            getRoleTypes(types, root.getParent(node)?.getDescriptor()) ??
            keywordGlyph?.types
        );
    });
    let category = $derived(getTokenCategory(node.types, roleTypes));

    // If requesed, localize the token's text.
    // Don't localize the name if the caret is in the name.
    let text = $derived(
        keywordWord ??
            keywordGlyph?.symbol ??
            (context && root && localize && $localize
                ? node.localized(
                      isInCaret,
                      node.isSymbol(Sym.Operator),
                      $localize,
                      root,
                      context,
                      $localizeTexts,
                  )
                : node.getText()),
    );

    /**
     * Whether this token renders as something other than its source text — a
     * keyword shown as a word or glyph, or a name shown in another language.
     *
     * The measurement layer indexes rendered text with *source* grapheme
     * offsets, so a token whose two texts differ in length has no interior
     * position either side can agree on. Marked on the element rather than
     * re-derived there, because only this component knows which substitution
     * ran; compared before the NBSP and emoji transforms below, which preserve
     * length and so are not substitutions. See measureTokenSegment.isSynthetic.
     */
    let synthetic = $derived(text !== node.getText());

    /**
     * Whether to draw this token as a chip: a proxy standing in for different
     * source text, which is otherwise indistinguishable from code the creator
     * wrote — and which changes under the caret with nothing to explain why.
     *
     * Every substitution qualifies except a text literal's quote delimiters,
     * which `Token.localized` swaps for the locale's preferred pair. Those are
     * single-character `Sym.Text` tokens, so the exclusion catches exactly the
     * quote marks: boxing every quote in a program would be noise, and a quote
     * does not revert at the caret the way a name does, so a chip would be
     * promising something untrue.
     */
    let proxy = $derived(synthetic && !node.isSymbol(Sym.Text));

    /** A URL token that reads as a link: a bare URL or email in markup. Not every
     *  one is — a scheme we don't allow isn't a link at all — and a URL inside a
     *  `WebLink` is left to `WebLinkView`. */
    let isURL = $derived(
        node.isSymbol(Sym.URL) &&
            !(root?.getParent(node) instanceof WebLink) &&
            linkHref(node.getText()) !== undefined,
    );

    // A bare URL renders as a real anchor when the caret is outside it, mirroring
    // WebLinkView — EXCEPT in a prose editor, where it never does. An anchor
    // stops the `pointerdown` that would place the caret, so an email address was
    // a hole in the text that could not be clicked into or edited, and it is a Tab
    // stop inside `role="application"`. It keeps its link appearance through
    // `linkText` below rather than through being an anchor.
    let proseEditor = $derived(format.prose !== undefined && format.editable);
    let linkedURL = $derived(
        isURL && !proseEditor && !($caret?.isIn(node, true) ?? false),
    );
    /** Styled as a link without being one. */
    let linkText = $derived(isURL && proseEditor);

    /**
     * Prepare the text for rendering: spaces become non-breaking, and emoji get
     * variation selectors so the right emoji font is chosen.
     *
     * A wrapping view keeps ordinary spaces, because a non-breaking one offers
     * the line nowhere to break — which is what left a paragraph of
     * documentation running off the side of a narrow read-only view instead of
     * wrapping. See `Format.wrapping`; it is off unless a view asks. Words in
     * blocks keep them too, since a comment there wraps within its block.
     */
    const spaced = $derived(
        format.wrapping === true || (format.block && node.isSymbol(Sym.Words))
            ? text
            : text.replaceAll(' ', '\xa0'),
    );
    // withDefaultColorEmoji, not withColorEmoji: the latter strips first, which
    // would erase a creator's explicit U+FE0E and force their monochrome emoji
    // back to color. This only upgrades emoji that carry no selector at all.
    let renderedText = $derived(
        node.isSymbol(Sym.Name) ||
            node.isSymbol(Sym.Text) ||
            node.isSymbol(Sym.Words)
            ? withDefaultColorEmoji(spaced)
            : spaced,
    );

    // Emoji render plan (undefined = a single bare text node). Rendered inline by
    // the content snippet below rather than through the TextOrPlaceholder →
    // EmojisRepaired component chain: those were two extra component instances on
    // EVERY token, which dominated windowed scrolling's mount cost (especially in
    // WebKit, where instantiation is several times slower).
    let runs = $derived(
        placeholder === undefined && text.length > 0
            ? emojiRuns(renderedText, true)
            : undefined,
    );
</script>

<!-- The token's text: a placeholder label, a ZWS to keep empty tokens
     measurable in text mode, or the (emoji-repaired) text. Mirrors
     TextOrPlaceholder/EmojisRepaired, inlined for the reason above. -->
{#snippet content()}{#if placeholder !== undefined}<span class="placeholder"
            ><LocalizedText path={placeholder} /></span
        >{:else if text.length === 0}{#if !format.block}&ZeroWidthSpace;{/if}{:else if runs === undefined}{renderedText}{:else}{#each runs as run}{#if run.cls === undefined}{run.text}{:else}<span
                    class={run.cls}>{run.text}</span
                >{/if}{/each}{/if}{/snippet}

{#if linkedURL}
    <!-- Stop pointerdown so the editor doesn't place the caret and re-render the anchor away before the click navigates. -->
    <!-- In text mode this <a> IS the merged element (no NodeView wrapper), so it
         carries the node identity/classes; in blocks mode the wrapper provides
         them, so we omit them here to avoid a duplicate id. -->
    <a
        class={!format.block
            ? `node-view Token token-view text ${node.getDescriptor()} ${(
                  highlight ?? []
              ).join(' ')}`
            : ''}
        class:removed={!format.block && removed}
        data-id={!format.block ? node.id : undefined}
        data-uiid={!format.block ? node.getDescriptor() : undefined}
        id={!format.block ? `node-${node.id}` : undefined}
        aria-label={!format.block ? description : undefined}
        href={linkHref(node.getText())}
        target="_blank"
        rel="noreferrer"
        onpointerdown={(event) => event.stopPropagation()}>{node.getText()}</a
    >
{:else if format.block && root}
    {@const parent = root.getParent(node)}
    {@const grandparent = parent ? root.getParent(parent) : undefined}
    <div
        class="token-view blocks token-category-{category} {format.definition?.getDescriptor() ||
            ''} {bracketDepthClass}"
        class:hide
        class:active
        class:editable
        class:placeholder={placeholder !== undefined}
        class:blockText={format.editable &&
            Caret.isTokenTextBlockEditable(node, parent)}
        class:added
        class:bracket={isBracket}
        class:words={node.isSymbol(Sym.Words)}
        data-id={node.id}
        data-synthetic={synthetic ? '' : null}
    >
        {#if editable && $project && node.isSymbol(Sym.Boolean)}<BooleanTokenEditor
                {node}
                project={$project}
            />{:else if $project && shorthand}<InputShorthandEditor
                {node}
                evaluate={shorthand.evaluate}
                bind={shorthand.bind}
                project={$project}
                {content}
            />{:else}{@render content()}{/if}
    </div>{#if format.editable && parent instanceof Reference && !(grandparent instanceof Evaluate && grandparent.fun === parent)}<MenuTrigger
            anchor={parent}

        ></MenuTrigger>{:else if format.editable && parent instanceof Input && parent.name === node}<MenuTrigger
            anchor={node}

        ></MenuTrigger>{:else if format.editable && parent instanceof Language && parent.slash === node}<MenuTrigger
            anchor={node}

        ></MenuTrigger>{:else if format.editable && parent instanceof Dimension && parent.name === node}<MenuTrigger
            anchor={node}

        ></MenuTrigger>{:else if format.editable && parent instanceof Unit && parent.slash === node}<MenuTrigger
            anchor={node}

        ></MenuTrigger>{:else if format.editable && parent instanceof Convert && parent.convert === node}<MenuTrigger
            anchor={node}
        ></MenuTrigger>{/if}
{:else}
    <!-- The MERGED text-mode element: this single <span> plays BOTH the node-view
         (identity/highlight/aria — formerly NodeView's wrapper div) AND token-view
         (category/state/text) roles. Tokens are leaves, so one element suffices;
         this halves the DOM for the most numerous node type. -->
    <span
        class="node-view Token token-view text {node.getDescriptor()} {kind ??
            ''} {(highlight ?? []).join(
            ' ',
        )} token-category-{category} {bracketDepthClass}"
        class:hide
        class:prose={format.prose === true}
        class:breakable={format.wrapping === true && node.isSymbol(Sym.Words)}
        class:link={linkText}
        class:active
        class:editable
        class:placeholder={placeholder !== undefined}
        class:added
        class:bracket={isBracket}
        class:synthesized={proxy}
        class:removed
        class:diff-returns={returns}
        class:highlighted={highlight !== undefined}
        data-id={node.id}
        data-synthetic={synthetic ? '' : null}
        data-uiid={node.getDescriptor()}
        id={`node-${node.id}`}
        aria-description={description}
        aria-hidden={hide ? 'true' : null}
    >
        {#if elided}<span class="elided" role="img" aria-label="elided">…</span
            >{:else}{@render content()}{/if}
    </span>
{/if}

<style>
    .token-view {
        display: inline-block;
        font-family: var(--wordplay-code-font);

        /** This allows us to style things up the the tree. */
        text-decoration: inherit;
    }

    /**
     * Prose: a token of markup being edited as the prose it is, rather than as
     * source. Set by the markup editor and absent everywhere else, so code is
     * untouched. An `\…\` example's program is rendered with `prose: false` (see
     * ExampleView), so code inside prose keeps the code font and its syntax
     * colours — which is what the read-only view shows too.
     *
     * The font is all this sets; the `display: inline` that lets a prose run
     * break across lines is applied by the markup editor to every token it
     * renders (see `.markup-editor .token-view` in MarkupEditor.svelte), and by
     * `.breakable` below everywhere else.
     */
    .token-view.prose {
        font-family: var(--wordplay-app-font);
    }

    /**
     * A markup run in a view that asked to wrap. The markup tokenizer emits one
     * `Sym.Words` token per run, so a paragraph is often a single token; as an
     * `inline-block` it is an atomic inline that cannot be split across lines, so
     * a doc's prose moved to the next line whole rather than continuing after the
     * `@Concept` link it follows. Scoped to `Sym.Words` because `transform` does
     * not apply to an inline box, and the bracket-depth rules below scale theirs.
     */
    .token-view.breakable {
        display: inline;
    }

    /* Prose is prose, not a literal: `Sym.Words` maps to the `literal` category,
       so without this every word of a paragraph is painted as a code literal —
       the blue that made the editor look nothing like the rendered markup. The
       selector is specific enough to beat the per-category rules below. */
    /* A bare URL or email in a prose editor still READS as a link, even though it
       is deliberately not an anchor there. Specificity has to beat the prose
       neutralization below, which is an attribute selector. */
    .token-view.prose.link,
    .token-view.prose.link[class*='token-category-'] {
        color: var(--wordplay-link-color);
        text-decoration: underline;
    }

    .token-view.prose[class*='token-category-'] {
        color: var(--wordplay-foreground);
        font-size: inherit;
    }

    /* The merged text-mode token owns these (they used to live on NodeView's
       wrapper, whose scoped rules no longer reach this element): the removed-node
       strikethrough, and the elided "…" marker. The token is positioned ONLY when
       the strikethrough overlay needs a containing block — making every token a
       positioned box (thousands of them, in one inline context) is a large WebKit
       layout cost (see the matching note in NodeView, where the same rule was
       removed from the node-view wrapper). */
    .token-view.removed {
        position: relative;
    }

    .token-view.removed::after {
        content: '';
        position: absolute;
        width: 100%;
        height: var(--wordplay-focus-width);
        top: 50%;
        inset-inline-start: 0;
        background: var(--wordplay-error);
    }

    /* Code only this version has — what restoring would bring back (#633).
       Drawn as a chip, the same device `.synthesized` above uses, because it
       says the same kind of thing: what you are reading is not what your
       project currently holds. It is dashed rather than solid so the two can
       be told apart when a localized keyword inside restored code is itself a
       chip.

       The token KEEPS its own syntax color: this is real code in the version
       being read, and dimming it would make the thing the reader came to see
       the least legible thing on the line. The dashes carry the meaning
       without relying on hue (WCAG 1.4.1).

       The outline is an `outline`, not a `border`: an outline takes no space,
       so a chip cannot shift the caret geometry measured from token rects. */
    .token-view.diff-returns {
        background: var(--wordplay-alternating-color);
        border-radius: var(--wordplay-border-radius);
        outline: var(--wordplay-border-width) dashed
            var(--wordplay-inactive-color);
        outline-offset: calc(-1 * var(--wordplay-border-width));
    }

    /* Only text mode needs the chip's own spacing, for the reason `.synthesized`
       gives above: blocks mode already separates tokens with a flex gap. */
    .token-view.text.diff-returns {
        padding: 0 0.2em;
        margin: 0 0.05em;
    }

    .elided {
        color: var(--wordplay-inactive-color);
        padding: 0 var(--wordplay-spacing-half);
    }

    /* The inlined content snippet's spans (formerly TextOrPlaceholder's and
       EmojisRepaired's scoped styles). The placeholder rule targets only the
       INNER label span — the token-view element itself also carries a
       `placeholder` class for state, which must not pick up the label styling. */
    .token-view .placeholder {
        font-style: italic;
        font-size: var(--wordplay-small-font-size);
    }
    .emoji-keycap {
        font-family: var(--wordplay-emoji-keycap-font);
    }
    .emoji-color {
        font-family: var(--wordplay-emoji-color-font);
    }
    .emoji-mono {
        font-family: var(--wordplay-emoji-mono-font);
    }

    /* A directly-dragged merged token dims like NodeView's `.dragged .token-view`
       (that scoped rule can't reach this element). Descendant tokens of a dragged
       parent are still covered by NodeView's `.dragged :global(.token-view)`. */
    .token-view.dragged {
        opacity: 0.25;
    }

    /* A token standing in for different source text (text mode) is shown as a subtle chip: a
       keyword rendered as its word or its symbol, or a name rendered in another language. The chip
       discloses that what you are reading is a rendering — the stored source says something else —
       which is also what explains why the token changes when the caret enters it. For a keyword
       word it does a second job: symbols carry no required surrounding space, so it keeps adjacent
       words from running together (e.g. count•# would otherwise read as "counttypenumber").
       Horizontal padding plus a thin margin give each a visible boundary without injecting
       whitespace into the text flow; the small margin avoids doubling space when a skinned keyword
       already had one. Blocks mode is excluded — it already separates tokens with a flex gap. */
    .token-view.text.synthesized {
        background: var(--wordplay-alternating-color);
        border-radius: var(--wordplay-border-radius);
        padding: 0 0.2em;
        margin: 0 0.05em;
    }

    .hide {
        width: 0;
        height: 0;
        overflow: hidden;
    }

    .token-view.added {
        animation: ybounce;
        animation-duration: calc(var(--animation-factor) * 500ms);
        animation-delay: 100ms;
    }

    :global(.hide) .token-view {
        width: 0;
        height: 0;
    }

    .token-view.editable {
        cursor: text;
    }

    .token-view.editable.blocks {
        cursor: grab;
        display: flex;
        flex-direction: row;
        gap: var(--wordplay-spacing-half);
    }

    /* Words keep the spaces at their edges, and wrap only in a comment. */
    .token-view.blocks.words {
        white-space: pre;
    }

    :global(.Doc) .token-view.blocks.words {
        white-space: pre-wrap;
        max-inline-size: var(--comment-measure, none);
    }

    :global(.dragging) .token-view.editable {
        cursor: grabbing;
    }

    /* Give all tokens in side a .Doc the doc color except those inside an .Example */
    :global(.Doc) .token-view {
        color: var(--wordplay-doc-color);
    }

    /* Language tags are a kind of type annotation — color all their tokens
       (slash, language code, dash, region) with the type color for parity. */
    :global(.Language) .token-view {
        color: var(--wordplay-type-color);
    }

    /* Relative, not the `small` keyword: absolute-size keywords resolve against the
       browser's base size, so doc tokens tracked neither --wordplay-font-size nor
       the editor's --zoom and rendered at a different size than the code. Token
       views are leaves, so this can't compound. */
    .token-category-docs {
        font-size: 0.85em;
        color: var(--wordplay-doc-color);
    }

    .token-category-delimiter,
    :global(.Example) .token-category-delimiter {
        color: var(--color-dark-grey);
    }

    /* Structural brackets get a fixed size bump in blocks mode so group
       boundaries are obvious. Fixed (not em) so deep nesting doesn't compound
       to ever-larger brackets. Weight, style, and tone come from the depth
       classes below. */
    .token-view.blocks.bracket {
        font-size: calc(var(--wordplay-font-size) * 1.2);
    }

    /* Nesting depth is conveyed by cycling four palette colors (counted per
       delimiter type), so a delimiter's color tells you its nesting level.
       Applies in text and blocks mode. */
    .token-view.bracket.bracket-depth-0 {
        color: var(--color-black);
        transform: scale(1.3);
    }
    .token-view.bracket.bracket-depth-1 {
        color: var(--color-orange-text);
        transform: scale(1.15);
    }
    .token-view.bracket.bracket-depth-2 {
        color: var(--color-black);
        transform: scale(1);
    }
    .token-view.bracket.bracket-depth-3 {
        color: var(--color-orange-text);
        transform: scale(0.85);
    }
    .token-view.bracket.bracket-depth-4 {
        color: var(--color-black);
        transform: scale(0.6);
    }
    .token-view.bracket.bracket-depth-5 {
        color: var(--color-orange-text);
        transform: scale(0.45);
    }

    .token-category-relation,
    :global(.Example) .token-category-relation {
        color: var(--wordplay-relation-color);
    }
    .token-category-share,
    :global(.Example) .token-category-share {
        color: var(--color-orange-text);
    }
    .token-category-eval,
    :global(.Example) .token-category-eval {
        color: var(--color-blue-text);
    }

    .token-category-name,
    :global(.Example) .token-category-name {
        color: var(--wordplay-foreground);
    }

    .token-category-type,
    :global(.Example) .token-category-type {
        color: var(--wordplay-type-color);
    }
    .token-category-operator,
    :global(.Example) .token-category-operator {
        color: var(--wordplay-operator-color);
    }
    .token-category-unknown,
    :global(.Example) .token-category-unknown {
        color: var(--color-pink);
    }
    .token-category-placeholder,
    :global(.Example) .token-category-placeholder {
        color: var(--wordplay-inactive-color);
    }

    .token-category-literal,
    :global(.Example) .token-category-literal {
        color: var(--color-blue-text);
    }

    :global(.Token):has(.token-category-docs):first-child {
        margin-inline-end: var(--wordplay-spacing);
    }

    :global(.Token):has(.token-category-docs):last-child {
        margin-inline-start: var(--wordplay-spacing);
    }

    .token-view.newline {
        display: block;
    }

    /* Hovering an editable token uses the same subtle 1px border in both text and blocks mode, so it
       reads as "you can edit this text" — not as a drop target. (Previously the blocks-mode hover used a
       loud --wordplay-hover outline + lifted shadow that looked like a drag/drop highlight.) */
    .text.editable:hover,
    .active,
    .token-view.editable.blocks.blockText:hover {
        outline: 1px solid var(--wordplay-border-color);
    }

    .token-view.editable.blocks.blockText {
        border-bottom: solid var(--wordplay-focus-width)
            var(--wordplay-border-color);
    }

    .token-view.editable.blocks.blockText:hover {
        cursor: text;
    }

    .StructureDefinition,
    .StreamDefinition {
        font-style: italic;
    }

    .StreamDefinition {
        text-decoration: underline dotted;
    }
</style>
