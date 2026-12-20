<script lang="ts" generics="NodeType extends Node">
    import EmptyView from '#components/editor/blocks/EmptyView.svelte';
    import MenuTrigger from '#components/editor/menu/MenuTrigger.svelte';
    import NodeView, {
        type Format,
    } from '#components/editor/nodes/NodeView.svelte';
    import WindowedStatements from '#components/editor/nodes/WindowedStatements.svelte';
    import {
        WINDOWING_ENABLED,
        WINDOWING_MIN_STATEMENTS,
    } from '#components/editor/util/windowModel.ts';
    import { getDragTarget, getEditor } from '#components/project/Contexts.ts';
    import { spaceIndicator } from '#db/Database.ts';
    import { InsertionPoint, kindAcceptsDrop } from '#edit/drag/Drag.ts';
    import Block from '#nodes/Block.ts';
    import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
    import Node from '#nodes/Node.ts';
    import { EXPLICIT_NEWLINE_TEXT } from '#parser/Spaces.ts';
    import type { Segment } from '#nodes/Paragraph.ts';
    import type KeysOfType from '#util/KeysOfType.ts';

    interface Props {
        /** The node containing a list of nodes to render */
        node: NodeType;
        /** A named field of the node type that is a list of Nodes. We permit value and node refs because markup can use them, but filter them. */
        field: KeysOfType<NodeType, (Node | Segment)[]>;
        /** An optional override if the node list is custom */
        filtered?: Node[];
        /** How to handle an empty list: hide (don't render anything), label (show a localized placeholder label), menu (show a compact trigger menu) */
        empty: 'hide' | 'label' | 'menu';
        /** The current format of the subtree */
        format: Format;
        /** Whether to show an append button */
        add?: boolean;
        /** What layout to use. Inline wraps automatically. */
        direction?: 'inline' | 'block';
        /** Whether to indent the list.*/
        indent?: boolean;
        /** Whether to wrap the list if it exceeds the width of its container */
        wrap?: boolean;
        /** Whether to inject line breaks. Only use once in a nesting tree! */
        breaks?: boolean;
    }

    let {
        node,
        field,
        filtered,
        empty,
        format,
        add = true,
        direction = 'inline',
        indent = false,
        wrap = false,
        breaks = false,
    }: Props = $props();

    let dragTarget = getDragTarget();
    let insertion = $derived(
        $dragTarget instanceof InsertionPoint &&
            $dragTarget.node === node &&
            $dragTarget.field === field
            ? $dragTarget
            : undefined,
    );

    // `node` chains up to NodeView's latched renderNode and so shouldn't be
    // undefined in practice, but guard the one read that would throw in case a
    // future mount path lacks that guarantee.
    let nodes = $derived.by(() => {
        if (filtered !== undefined) return filtered;
        // The field holds nodes and, in markup, value and node references;
        // only the nodes are rendered.
        const value: unknown = node === undefined ? undefined : node[field];
        return Array.isArray(value)
            ? value.filter((item): item is Node => item instanceof Node)
            : [];
    });

    /** Whether this list holds expressions, so its "+" can append an empty
     *  slot to type into rather than open a menu (#1484). */
    let takesSlot = $derived.by(() => {
        const kind = node.getFieldNamed(String(field))?.kind;
        return (
            kind !== undefined &&
            kindAcceptsDrop(kind, [ExpressionPlaceholder.make()])
        );
    });

    // Virtualize only an editor's root block's (long) statement list in text mode;
    // every other list and blocks mode renders normally. Gated OFF by
    // WINDOWING_ENABLED. The editor-context check excludes read-only RootViews
    // (concept docs, previews) that render outside a scroll container, where the
    // window would never grow past its initial buffer and silently truncate content.
    const editor = getEditor();
    let windowable = $derived(
        WINDOWING_ENABLED &&
            editor !== undefined &&
            field === 'statements' &&
            node instanceof Block &&
            node.isRoot() &&
            nodes.length > WINDOWING_MIN_STATEMENTS,
    );
</script>

{#snippet insertFeedback()}
    <!--  Need a zero with space here to ensure baseline alignment has text to calculate on.
          Otherwise, the baseline is pushed down, causing a layout gap that prevents the pointer
          from remaining stably under the pointer during a drag, causing a flickering. -->
    <div class="insertion-feedback">&ZeroWidthSpace;</div>
{/snippet}

{#snippet append()}{#if format.editable && nodes.length > 0 && add}{@const anchor =
            { parent: node, field: String(field), index: nodes.length }}<div
            class="append"
            ><MenuTrigger
                {anchor}
                insert
                activate={takesSlot && $editor
                    ? () => $editor?.appendSlot(anchor)
                    : undefined}
            /></div
        >{/if}{/snippet}

{#snippet items()}
    {#each nodes as node, index}
        {#if insertion?.index === index}
            {@render insertFeedback()}
        {/if}
        <!-- If in blocks mode and we're wrapping, render line breaks. Each
             break wraps the row (inline) or adds a blank line (block). When
             whitespace display is on, the break also shows a ↵ marker so
             the gap is explained. -->
        {#if format.block && breaks && format.spaces}
            {@const space = format.spaces.getSpace(node)}
            {@const leading = index === 0 && direction === 'block'}
            {#each space.split('\n').slice(0, -1), index}
                <div
                    class="break"
                    class:first={index === 0}
                    class:leading
                    data-node-id={node.id}
                    data-newline={index}
                    >{#if $spaceIndicator}<span class="newline-marker"
                            >{EXPLICIT_NEWLINE_TEXT}</span
                        >{/if}</div
                >
            {/each}
        {/if}
        <NodeView {node} {format} {index} />
    {:else}
        <EmptyView
            {node}
            {field}
            style={empty}
            {format}
            index={0}
            inserting={insertion?.index === 0}
        />
    {/each}
    <!-- Render line breaks between the last node and whatever follows the sequence -->
    {#if format.block && breaks && direction === 'block' && format.spaces && nodes.length > 0}
        {@const allTokens = format.spaces.getTokens()}
        {@const lastLeaf = nodes.at(-1)?.leaves().at(-1)}
        {@const lastLeafIdx =
            lastLeaf !== undefined ? allTokens.indexOf(lastLeaf) : -1}
        {@const trailingToken =
            lastLeafIdx >= 0 ? allTokens[lastLeafIdx + 1] : undefined}
        {@const trailingSpace = trailingToken
            ? format.spaces.getSpace(trailingToken)
            : ''}
        {#each trailingSpace.split('\n').slice(0, -1), index}
            <div
                class="break"
                data-node-id={trailingToken?.id}
                data-newline={index + 1}
                >{#if $spaceIndicator}<span class="newline-marker"
                        >{EXPLICIT_NEWLINE_TEXT}</span
                    >{/if}</div
            >
        {/each}
    {/if}
    {#if nodes.length > 0}
        {#if insertion?.index === nodes.length}
            {@render insertFeedback()}
        {/if}
        {@render append()}
    {/if}
{/snippet}

{#snippet list()}
    {#if nodes.length > 0 || empty !== 'hide'}
        <!-- These data attributes are used by Editor.svelte:getBlockInsertionPoint() -->
        <div
            class="node-list"
            class:indent
            class:wrap
            class:editable={format.editable}
            class:empty={nodes.length === 0}
            data-field={field}
            data-direction={direction}
        >
            {@render items()}
        </div>
    {/if}
{/snippet}

{#if format.block}
    {@render list()}
{:else if windowable}
    <WindowedStatements statements={nodes} {format} />
{:else}
    {#each nodes as node, index}<NodeView {node} {format} {index} />{/each}
{/if}

<style>
    .node-list {
        display: flex;
        flex-direction: row;
        gap: 0;
        align-items: baseline;
        min-width: var(--wordplay-spacing);
        min-height: var(--wordplay-spacing);
    }

    [data-direction='block'].node-list {
        flex-direction: column;
        /* Don't stretch column children (e.g. the .append button) to the
           column's full width — they should size to their content. */
        align-items: start;
        gap: var(--wordplay-block-stack-gap);
        padding-block-start: var(--wordplay-spacing-half);
        padding-block-end: var(--wordplay-spacing-half);
    }

    [data-direction='inline'].node-list {
        padding-inline-start: var(--wordplay-spacing-half);
        padding-inline-end: var(--wordplay-spacing-half);
    }

    [data-direction='inline'].node-list.wrap {
        flex-wrap: wrap;
        row-gap: var(--wordplay-spacing-half);
    }

    /* A comment's words, links and examples wrap together, as its words do; see
       `.words` in TokenView. The extra keeps the "+" beside a full line. */
    :global(.Doc .Paragraph > .node-list.wrap) {
        max-inline-size: calc(var(--comment-measure, 100%) + 3em);
    }

    .node-list.indent {
        margin-inline-start: var(--wordplay-spacing);
    }

    .insertion-feedback {
        pointer-events: none;
        align-self: stretch;
        background-color: var(--wordplay-highlight-color);
    }

    [data-direction='inline'] > .insertion-feedback {
        width: var(--wordplay-focus-width);
        /* Takes no room: an item that moved out from under the pointer as the
           bar appeared could no longer be dropped on. */
        margin-inline: calc(-0.5 * var(--wordplay-focus-width));
    }
    [data-direction='block'] > .insertion-feedback {
        width: 100%;
        height: var(--wordplay-focus-width);
        margin-block-start: var(--wordplay-block-insertion-margin);
        margin-block-end: var(--wordplay-block-insertion-margin);
    }

    .append {
        margin-inline-start: var(--wordplay-spacing-half);
    }

    .break {
        display: block;
        color: var(--wordplay-inactive-color);
    }

    /* The ↵ marker shown inside breaks when "show whitespace" is on. Small
       and dim so it labels the gap without competing with the code. */
    .newline-marker {
        font-size: var(--wordplay-small-font-size);
        color: var(--wordplay-inactive-color);
        line-height: 1;
    }

    /* In an inline-direction node-list, breaks force a wrap by occupying a
       full row (flex-basis: 100%) and add a line-height of vertical space. */
    [data-direction='inline'] > .break {
        flex-basis: 100%;
        min-height: var(--wordplay-min-line-height);
    }

    /* In a column list, breaks add space for blank-line newlines (e.g.
       MarkupView paragraph separation). The newline marker itself is
       rendered inline by Space.svelte before the next token, so the
       break div is empty. */
    [data-direction='block'] > .break {
        min-height: var(--wordplay-min-line-height);
    }

    /* Compact draws a blank line as a thin row: a program in blocks is already
       far taller than its text, and its blocks are already apart. */
    :global(.density-compact) [data-direction='block'] > .break {
        min-height: var(--wordplay-spacing);
    }

    /* Blank lines above a list's first item separate it from nothing, so they
       take no room. They stay in the DOM for the caret, like `.first`. */
    [data-direction='block'] > .break.leading,
    :global(.density-compact) [data-direction='block'] > .break.leading {
        min-height: 0;
        max-height: 0;
    }

    /* The first break in a leading whitespace's break sequence is the
       implicit one that pairs with the column gap or inline wrap, so
       collapse it to zero. CaretView.svelte depends on it being in the DOM. */
    .break.first {
        min-height: 0;
        max-height: 0;
    }

    /* In vertical lists, the first break is implicit (paired with the
       column gap), so its marker would be visual noise — hide it even
       when "show whitespace" is on. */
    [data-direction='block'] > .break.first .newline-marker {
        display: none;
    }

    /* In vertical lists, suppress the inline space/tab characters that
       precede each item. Indentation-as-content is just visual noise in a
       column-flex layout — newlines are already represented by break divs.
       We hide the inner .space-text rather than the .space wrapper so the
       wrapper stays in the DOM (CaretView looks it up by data-id). */
    [data-direction='block'] > :global(.space) > :global(.space-text) {
        display: none;
    }
</style>
