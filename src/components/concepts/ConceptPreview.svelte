<script lang="ts">
    import ConceptLinkUI from '#components/concepts/ConceptLinkUI.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import OutputPreview from '#components/concepts/OutputPreview.svelte';
    import TypeView from '#components/concepts/TypeView.svelte';
    import Note from '#components/widgets/Note.svelte';
    import { copyNode } from '#components/editor/commands/Clipboard.ts';
    import {
        getAnnouncer,
        getConceptIndex,
        getDragged,
    } from '#components/project/Contexts.ts';
    import getScrollParent from '#components/util/getScrollParent.ts';
    import RootView from '#components/project/RootView.svelte';
    import getNodeView from '#components/editor/nodes/nodeToView.ts';
    import type Concept from '#concepts/Concept.ts';
    import GalleryHowConcept from '#concepts/GalleryHowConcept.ts';
    import HowConcept from '#concepts/HowConcept.ts';
    import { blocks, locales } from '#db/Database.ts';
    import Expression, { ExpressionKind } from '#nodes/Expression.ts';
    import type Node from '#nodes/Node.ts';
    import type Type from '#nodes/Type.ts';
    import getPreferredSpaces from '#parser/getPreferredSpaces.ts';
    import Spaces from '#parser/Spaces.ts';
    import { CONFIRM_SYMBOL } from '#parser/Symbols.ts';

    interface Props {
        node: Node;
        concept?: Concept | undefined;
        spaces?: Spaces | undefined;
        type?: Type | undefined;
        describe?: boolean;
        inline?: boolean;
        /** Whether to render as blocks. Defaults to the viewer's app-wide mode;
         *  callers showing code inside a sentence pass false, because a block's
         *  box chrome can't sit on a line of prose. */
        blocks?: boolean;
        outline?: boolean;
        elide?: boolean;
        localize?: boolean;
    }

    let {
        node,
        concept = undefined,
        spaces = undefined,
        type = undefined,
        describe = true,
        inline = false,
        blocks: blocksMode = undefined,
        outline = true,
        elide = false,
        // Examples and concept-code views default to *not* filtering by the
        // current locale — they are samples of code, so every translation
        // should be visible. Callers that want locale-aware filtering can
        // opt in by setting `localize`.
        localize = false,
    }: Props = $props();

    /** The caller's choice when it made one, otherwise the viewer's app-wide
     *  mode. Read once here so the class hooks and the RootView can't disagree. */
    const asBlocks = $derived(blocksMode ?? $blocks);

    /** Whether the block for this node draws no box of its own (a lone name,
     *  number, unit or type), so a palette can give it one to grab (#1484). */
    const chromeless = $derived.by(() => {
        const kind = getNodeView(node).style.kind;
        return asBlocks && (kind === 'none' || kind === 'type');
    });

    let dragged = getDragged();

    // Find out if the project this view is in is a real editable project.
    const index = getConceptIndex();
    const draggable = $derived(
        index !== undefined && index.index?.project.getName() !== 'guide',
    );

    function handlePointerDown(event: PointerEvent) {
        if (event.button !== 0) return; // Only primary button
        event.stopPropagation();
        // Release the implicit pointer capture so events can travel to other components.
        if (event.target instanceof Element)
            event.target.releasePointerCapture(event.pointerId);

        // Set the dragged node to a deep clone of the (it may contain nodes from declarations that we don't want leaking into the program);
        if (dragged) dragged.set([node.clone()]);
    }

    // Briefly shows a confirmation after copying, so the code views give feedback that they were copied.
    let copied = $state(false);
    let copiedTimeout: ReturnType<typeof setTimeout> | undefined;

    const announce = getAnnouncer();

    /** How much of the copied code the confirmation reads back. */
    const CopiedPreviewLength = 60;

    async function copy() {
        // Copy node needs a source to manage spacing, so we make one.
        const spaces = getPreferredSpaces(node);
        const result = await copyNode(node, spaces);
        const language = $locales.getLanguages()[0];
        // A refusal (no clipboard permission) is said, not just not shown.
        if (typeof result === 'function') {
            if (announce && $announce)
                $announce(
                    'ignored',
                    language,
                    $locales.getPrimaryPlainText(result),
                );
            return;
        }
        copied = true;
        if (copiedTimeout) clearTimeout(copiedTimeout);
        copiedTimeout = setTimeout(() => (copied = false), 1000);
        // The checkmark is the only confirmation otherwise, and it is
        // aria-hidden: say what was copied, as the editor's own copy does.
        if (announce && $announce) {
            const code = node.toWordplay(spaces).trim();
            $announce(
                'command',
                language,
                $locales
                    .concretize((l) => l.ui.feedback.copied, {
                        text:
                            code.length > CopiedPreviewLength
                                ? `${code.slice(0, CopiedPreviewLength)}…`
                                : code,
                    })
                    .toText(),
            );
        }
    }

    // How-to concepts preview the *output* of their starred/first example (playable on
    // demand) instead of code, falling back to the code (the {@render code()} snippet) when
    // the output isn't a Stage. This is bundled here so every place that renders a concept
    // (the how-to grid, search results, …) gets it automatically.
    let howConcept = $derived(
        concept instanceof HowConcept || concept instanceof GalleryHowConcept
            ? concept
            : undefined,
    );
    let isHowTo = $derived(howConcept !== undefined);
    let example = $derived(howConcept?.getPreviewExample());

    // How-to code previews show at full size anchored to the tile's start corner
    // (the tile clips any overflow), so the fixed elide clip would wrongly crop
    // them differently; only non-how-to previews elide.
    let elideCode = $derived(elide && !isHowTo);

    // A short hint describing what the concept does, shown below the concept link
    // to help creators learn unfamiliar language constructs (see issue #1036).
    let note = $derived(concept?.getDescription($locales));

    // The output preview is windowed: it mounts (spinning up an evaluator + output DOM) only
    // while the tile is near the viewport and unmounts when it scrolls far away, so a long list
    // of how-tos keeps a bounded number of live evaluators instead of accumulating them. Two
    // observers form a hysteresis band (mount within MOUNT_MARGIN, unmount past UNMOUNT_MARGIN)
    // so a tile sitting on the boundary can't thrash, and the placeholder reserves the same 4:3
    // box so mount/unmount never shifts scroll. The mount margin is generous so a preview mounts
    // and evaluates *before* it scrolls into view, leaving no empty frame. `playing` is local;
    // OutputPreview's registry enforces one-playing-at-a-time globally.
    const MOUNT_MARGIN = 600; // px from the scroll root within which a tile may mount
    const UNMOUNT_MARGIN = 1200; // px past which a tile unmounts (the gap is the hysteresis band)
    let view = $state<HTMLElement>();
    let visible = $state(false);
    let playing = $state(false);
    let near = $state(false); // within the mount band
    let gone = $state(false); // outside the unmount band
    $effect(() => {
        const el = view;
        if (!isHowTo || !(el instanceof HTMLElement)) return;
        // No IntersectionObserver (SSR/tests): just show the preview.
        if (typeof IntersectionObserver === 'undefined') {
            visible = true;
            return;
        }
        const root = getScrollParent(el) ?? null;
        const mount = new IntersectionObserver(
            (entries) => (near = entries.some((entry) => entry.isIntersecting)),
            { root, rootMargin: `${MOUNT_MARGIN}px` },
        );
        const unmount = new IntersectionObserver(
            (entries) =>
                (gone = entries.every((entry) => !entry.isIntersecting)),
            { root, rootMargin: `${UNMOUNT_MARGIN}px` },
        );
        mount.observe(el);
        unmount.observe(el);
        return () => {
            mount.disconnect();
            unmount.disconnect();
        };
    });
    // Turn the two bands into the windowed `visible`. Mount eagerly as soon as a tile is near
    // (even mid-scroll) so previews are never empty when they reach the viewport; the generous
    // mount margin gives them a head start. A playing tile is never unmounted out from under the
    // viewer.
    $effect(() => {
        if (gone) {
            if (!playing) visible = false;
        } else if (near) visible = true;
    });
</script>

{#snippet code()}
    <!-- `span` rather than `div` so the element is intrinsically inline.
         Before scoped CSS applies on a hard refresh (the brief window
         where the browser has parsed the HTML but not yet the `<style>`),
         `<div>` would render as block and inline examples would briefly
         stack vertically before settling. Spans default to `inline` and
         the CSS below then upgrades them to `inline-flex` / `flex` /
         `inline-block` without a layout shift. -->
    <span class="code" class:inline>
        <span
            role="textbox"
            aria-label={$locales.getPrimaryPlainText(
                (l) => node.getLocalePath()(l).name,
            )}
            aria-readonly="true"
            class:blocks={asBlocks}
            class:chromeless
            class="node"
            class:outline={outline && !asBlocks}
            class:draggable={dragged !== undefined && draggable}
            class:inline
            class:elide={elideCode}
            class:evaluate={node instanceof Expression &&
                node.getKind() === ExpressionKind.Evaluate}
            class:definition={node instanceof Expression &&
                node.getKind() === ExpressionKind.Definition}
            tabindex={draggable ? 0 : 0}
            onpointerdown={handlePointerDown}
            onkeydown={(event) => {
                if (event.key === 'c' && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    copy();
                }
            }}
            ><RootView
                {node}
                {inline}
                {spaces}
                blocks={asBlocks}
                elide={elideCode}
                locale={localize ? $locales.getLocale() : null}
                inert={!draggable}
            /></span
        >{#if copied}<span class="copied" aria-hidden="true"
                >{CONFIRM_SYMBOL}</span
            >{/if}{#if type && concept}&nbsp;<TypeView
                {type}
                context={concept.context}
            />
        {/if}
    </span>
{/snippet}

{#snippet howToTile()}
    <!-- Frame the how-to code fallback in the same 4:3 box the output preview and
         placeholder use, so every how-to card is the same size regardless of
         whether it shows output or code (issue #1182). The code shows at full size
         anchored to the start corner; the box clips any overflow. -->
    <div class="how-tile">{@render code()}</div>
{/snippet}

{#snippet link()}
    {#if describe && concept}
        <span class="link">
            <ConceptLinkUI link={concept} symbolic={false} />
        </span>
    {/if}
{/snippet}

<span class="view" class:how={isHowTo} class:inline bind:this={view}>
    {#if isHowTo && !inline}
        {#if !visible}
            <div class="placeholder"></div>
        {:else if example}
            <OutputPreview
                {example}
                {playing}
                onPlay={() => (playing = true)}
                onStop={() => (playing = false)}
            >
                {#snippet fallback()}{@render howToTile()}{/snippet}
            </OutputPreview>
        {:else}
            {@render howToTile()}
        {/if}
    {:else}
        {@render code()}
    {/if}
    {@render link()}
    {#if note && describe && concept && !inline && !isHowTo}
        <!-- The code's NodeView already exposes this same text via aria-label, so the
             visible hint is hidden from assistive tech to avoid reading it twice.
             `inert` rather than `aria-hidden`: the hint is markup and can contain
             concept links, which are focusable, and a focusable thing inside an
             `aria-hidden` subtree is an axe violation (`aria-hidden-focus`). `inert`
             hides it *and* takes it out of the tab order, which is what was meant. -->
        <span class="note-wrap" inert>
            <Note inline
                ><MarkupHTMLView
                    markup={{ perLocale: (l) => concept?.getDescription(l) }}
                    inline
                /></Note
            >
        </span>
    {/if}
</span>

<style>
    .view {
        display: inline-flex;
        flex-direction: column;
        touch-action: pan-y;
        /* Half spacing inside a preview (between code and its concept link) so the
           larger gap *between* previews reads as the segmentation boundary. */
        gap: var(--wordplay-spacing-half);
    }

    /* How-to previews show a full-width output stage, so they fill their column. */
    .view.how {
        display: flex;
        width: 100%;
    }

    /* Placeholder reserves the stage's box until the tile scrolls into view. */
    .placeholder {
        width: 100%;
        aspect-ratio: 4 / 3;
        border-radius: var(--wordplay-border-radius);
        background: var(--wordplay-alternating-color);
    }

    /* The how-to code fallback's frame, matching OutputPreview's .stage box so a
       code-only how-to card is the same size as an output one (issue #1182). The
       code is already elided, so it's centered and clipped within the box. */
    .how-tile {
        width: 100%;
        aspect-ratio: 4 / 3;
        border-radius: var(--wordplay-border-radius);
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        overflow: hidden;
        display: flex;
        /* Anchor the code to the tile's inline-start/block-start corner, shown at
           full size; the box clips anything that overflows. */
        align-items: flex-start;
        justify-content: flex-start;
        padding: var(--wordplay-spacing);
    }

    /* Indent the concept link to match the code's inset (the outline padding, or the
       inline node's left padding), so the link text aligns with the code text. */
    .link {
        padding-inline-start: var(--wordplay-spacing);
    }

    /* Bound the hint so a long sentence can't widen the column or run past two lines.
       Indented to align with the link/code text. The tighter line-height removes the
       extra leading the prose context would otherwise add above the first line, so the
       gap above the note matches the code→link gap. */
    .note-wrap {
        padding-inline-start: var(--wordplay-spacing);
        max-width: 20em;
        line-height: 1.25;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }

    .node {
        display: inline-block;
        vertical-align: middle;
        user-select: none;
        -webkit-user-select: none;

        /* Allow vertical scroll of parent while still delivering pointer events for drag. */
        touch-action: pan-y;
    }

    /* Inline-in-prose examples flow as inline code and wrap with the surrounding
       text at the <wbr> break points the editor emits, instead of sizing to the
       program's full single-line width and widening the paragraph. baseline (not
       middle) so they sit on the prose baseline. */
    .view.inline,
    .code.inline,
    .node.inline {
        display: inline;
    }

    .node.inline {
        vertical-align: baseline;
        /* Multi-token examples break at the <wbr> opportunities between tokens,
           but a single over-long token (e.g. a long text literal) has none and
           would still overflow the paragraph. anywhere lets such a token break
           internally as a last resort, so the example never exceeds its column. */
        overflow-wrap: anywhere;
    }

    .outline {
        padding: var(--wordplay-spacing);
        border: var(--wordplay-border-color) solid var(--wordplay-border-width);
        border-radius: 1px var(--wordplay-border-radius)
            var(--wordplay-border-radius) 1px;
    }

    .draggable {
        cursor: grab;
    }

    /* Elided previews are clipped to a 2:1 box (max-width is twice max-height) so
       both tall and long samples stay compact. */
    .node.elide {
        max-height: 10ex;
        max-width: 20ex;
        overflow: hidden;
    }

    .node.elide.blocks {
        max-height: 20ex;
        max-width: 40ex;
    }

    .code {
        display: flex;
        flex-direction: row;
        flex-wrap: nowrap;
        align-items: baseline;
    }

    /* Brief confirmation that the code view was copied. */
    .copied {
        margin-inline-start: var(--wordplay-spacing-half);
        color: var(--wordplay-link-color);
        animation: popUp calc(var(--animation-factor) * 0.3s) ease-out;
    }

    @keyframes popUp {
        0% {
            transform: scale(0.5);
            opacity: 0;
        }
        100% {
            transform: scale(1);
            opacity: 1;
        }
    }

    .node:focus,
    .node.draggable:hover {
        outline: var(--wordplay-focus-width) solid var(--wordplay-hover);
        box-shadow: var(--color-shadow) 4px 4px 4px;
    }

    .node:focus {
        outline-color: var(--wordplay-focus-color);
        box-shadow: var(--color-shadow) 4px 4px 4px;
    }

    /* Inline examples embedded in paragraph text (the only call site that
       passes outline={false}). Give them a neutral rounded border and a
       subtle alternating background so they're visually separated from
       surrounding prose — names share the text color, so without this they
       blur into the sentence. Text mode only: in blocks mode the block's own
       box chrome (border, padding, background) already separates it from prose,
       so the extra background would just double up. */
    .node:not(:global(.outline)):not(.blocks) {
        border-radius: var(--wordplay-border-radius);
        padding-inline-start: var(--wordplay-spacing);
        padding-inline-end: var(--wordplay-spacing);
        background: var(--wordplay-alternating-color);
    }
</style>
