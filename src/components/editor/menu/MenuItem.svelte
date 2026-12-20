<script lang="ts">
    import Emoji from '#components/app/Emoji.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import RootView from '#components/project/RootView.svelte';
    import Note from '#components/widgets/Note.svelte';
    import getMenuNoteMarkup from './menuNote';
    import { getUnitKey, getUnitNameMarkup } from './unitName';
    import menuItemLabel from './menuItemLabel.ts';
    import setKeyboardFocus from '#components/util/setKeyboardFocus.ts';
    import { blocks, locales } from '#db/Database.ts';
    import Menu, { RevisionSet } from '#edit/menu/Menu.ts';
    import Replace from '#edit/revision/Replace.ts';
    import Revision from '#edit/revision/Revision.ts';
    import type Node from '#nodes/Node.ts';
    import NumberLiteral from '#nodes/NumberLiteral.ts';
    import PropertyReference from '#nodes/PropertyReference.ts';
    import Reference from '#nodes/Reference.ts';
    import getPreferredSpaces from '#parser/getPreferredSpaces.ts';
    import {
        hoverSelects,
        isTap,
        type PressPoint,
        pointerMoved,
    } from '#components/editor/menu/menuPointer.ts';

    interface Props {
        entry: Revision;
        menu: Menu;
        id: string;
        handleItemClick: (item: Revision | RevisionSet | undefined) => void;
    }

    let { entry, menu = $bindable(), id, handleItemClick }: Props = $props();

    let view: HTMLDivElement | undefined = $state(undefined);

    /** Where the pointer went down, so a pan over the list isn't read as a choice. */
    let pressPoint: PressPoint | undefined = undefined;

    /** The selected item is always rendered/labeled (see `visible` below) so a
     *  screen reader reading the menu's active descendant never races the
     *  intersection observer. */
    let isSelected = $derived(menu.getSelection() === entry);

    /** Is removal */
    let isRemoval = $derived(entry.isRemoval());

    /** Get the node created after the revision, for possible rendering */
    let [newNode] = $derived(entry.getEditedNode($locales));

    /** What this suggestion would insert, then what kind of thing it is (see
     *  menuItemLabel, which the editor also uses to announce a live menu). */
    let itemLabel = $derived(menuItemLabel(entry, $locales));

    /** The note under the suggestion. A unit is named per chosen locale, so
     *  MarkupHTMLView echoes it the way it echoes any other multilingual text —
     *  primary first, the rest dimmed, each in its own language and direction.
     *  Everything else is one Markup in the primary locale. */
    let noteMarkup = $derived.by(() => {
        if (newNode === undefined) return undefined;
        // A plain number says everything there is to say about itself.
        if (
            newNode instanceof NumberLiteral &&
            (newNode.unit === undefined || newNode.unit.isUnitless())
        )
            return undefined;
        const unit = getUnitKey(newNode);
        const names =
            unit === undefined ? undefined : getUnitNameMarkup(unit, $locales);
        return (
            names ??
            getMenuNoteMarkup(
                newNode,
                entry.context,
                $locales,
                entry.getReferredDefinition(),
            )
        );
    });

    /** The picture of a value whose name is written as a word (`trumpet` for
     *  🎺), shown beside the name: the picture is quicker to find, and the name
     *  is what will be in the code. */
    let picture = $derived.by(() => {
        if (!(
            newNode instanceof Reference || newNode instanceof PropertyReference
        ))
            return undefined;
        const symbol = entry
            .getReferredDefinition()
            ?.names.getPreferredName($locales.getLocales(), true);
        const written =
            newNode instanceof Reference
                ? newNode.getName()
                : newNode.name?.getName();
        return symbol?.isSymbolic() && symbol.getName() !== written
            ? symbol.getName()
            : undefined;
    });

    /** If a removal, get a duplicated parent node, and list of nodes to be removed */
    let [parent, removed] = $derived(entry.getRemovalContext());

    /** For a Replace, find descendants of the rendered node that are reused
     *  (reference-equal) from the original being replaced and whose serialized
     *  form spans more than 3 lines. Those are elided to "…" so the menu item
     *  doesn't get dominated by unchanged code. Top-down walk: once a subtree
     *  is elided, we don't descend into it (no double-eliding). */
    let elided = $derived.by<Node[]>(() => {
        if (isRemoval || !(entry instanceof Replace) || newNode === undefined)
            return [];
        const originalNodes = new Set<Node>(entry.node.nodes());
        // Use preferred spaces so multi-line constructs report real line counts.
        // toWordplay() with no spaces collapses everything onto one line.
        const spaces = getPreferredSpaces(newNode);
        const result: Node[] = [];
        function walk(n: Node) {
            if (
                n !== newNode &&
                originalNodes.has(n) &&
                n.toWordplay(spaces).split('\n').length > 3
            ) {
                result.push(n);
                return;
            }
            for (const child of n.getChildren()) walk(child);
        }
        walk(newNode);
        return result;
    });

    /** Lazily mount the (expensive) RootView preview only once this item scrolls
     *  into the menu's scroll container. A long candidate list (e.g. a Language
     *  node's ~50 locale options) would otherwise mount dozens of node-view
     *  trees up front — slow to show, and slow to tear down on dismiss. Both
     *  the `.revisions` list and a `.submenu` carry role="menu", so that's the
     *  right intersection root for top-level and submenu items alike. Latch
     *  visible so scrolling back and forth doesn't thrash mount/unmount. */
    let visible = $state(false);
    $effect(() => {
        const el = view;
        if (!(el instanceof HTMLElement) || visible) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    visible = true;
                    observer.disconnect();
                }
            },
            { root: el.closest('[role="menu"]'), rootMargin: '100px' },
        );
        observer.observe(el);
        return () => observer.disconnect();
    });
</script>

<div
    role="menuitem"
    tabindex="-1"
    bind:this={view}
    {id}
    aria-label={visible || isSelected ? itemLabel : undefined}
    onpointerdown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        pressPoint = { x: event.clientX, y: event.clientY };
    }}
    onpointerup={(event) => {
        if (pressPoint === undefined) return;
        const tap = isTap(pressPoint, event);
        pressPoint = undefined;
        if (!tap) return;
        event.preventDefault();
        event.stopPropagation();
        handleItemClick(entry);
    }}
    onpointercancel={() => (pressPoint = undefined)}
    onpointermove={(event) => {
        if (!hoverSelects(event.pointerType) || !pointerMoved(event)) return;
        if (menu.getSelection() === entry) return;
        // A live menu keeps focus in the code, so hovering selects without
        // focusing; otherwise focus is the selection.
        if (menu.isLive()) {
            const index = menu.getSelectionFor(entry);
            if (index) menu = menu.withSelection(index);
        } else if (view && menu.getOrganization().includes(entry))
            setKeyboardFocus(view, 'Focusing menu item on pointer move');
    }}
    class={`revision ${menu.getSelection() === entry ? 'selected' : ''}`}
    onfocusin={() => {
        const index = menu.getSelectionFor(entry);
        if (index) menu = menu.withSelection(index);
    }}
>
    {#if visible || isSelected}
        {#if newNode !== undefined}
            {#if picture !== undefined}<span class="picture" aria-hidden="true"
                    ><Emoji text={picture} /></span
                >{/if}
            <RootView
                node={isRemoval ? parent : newNode}
                locale={picture === undefined ? 'symbolic' : null}
                blocks={$blocks}
                inline={true}
                removed={isRemoval ? removed : []}
                {elided}
            />
            {#if !isRemoval && noteMarkup !== undefined}
                <!-- A doc-derived preview of what this node does. The row's aria-label
                     already speaks the node's (concise) description, so this visible hint
                     is aria-hidden to avoid a screen reader reading two summaries. -->
                <span class="note-wrap" aria-hidden="true">
                    <Note inline
                        ><MarkupHTMLView markup={noteMarkup} inline /></Note
                    >
                </span>
            {/if}
        {:else}
            <MarkupHTMLView markup={entry.getDescription($locales)} />
        {/if}
    {:else}
        <!-- Reserve a line of height until the preview mounts, so the scrollbar
             and intersection bounds stay stable. -->
        <span class="placeholder" aria-hidden="true"></span>
    {/if}
</div>

<style>
    .revision {
        padding: var(--wordplay-spacing);
        cursor: pointer;
        border-top: dashed var(--wordplay-border-color)
            var(--wordplay-border-width);
    }

    .revision:first-child {
        border-top: none;
    }

    /* Preview nodes are static samples, not editor content, so they shouldn't
       play the block "pop" entry animation. Dozens fire at once when the menu
       opens (and again as items lazily scroll in), adding paint churn and a
       ~200ms settle that reads as lag. */
    .revision :global(.node-view) {
        animation: none;
    }

    /* Approximate one line of a rendered preview so off-screen items still
       occupy space before they lazily mount. */
    .placeholder {
        display: block;
        min-height: 1.3em;
    }

    .revision:last-child {
        border-bottom-left-radius: var(--wordplay-border-radius);
        border-bottom-right-radius: var(--wordplay-border-radius);
    }

    /* Selected as well as focused: a live menu keeps focus in the code, so its
       selection has no focus to be drawn from. */
    .revision:focus,
    .revision.selected {
        outline: var(--wordplay-focus-color) solid var(--wordplay-focus-width);
        outline-offset: calc(-1 * var(--wordplay-focus-width));
    }

    .revision:hover {
        background: var(--wordplay-hover);
        /* Text and links on the gold, per --wordplay-hover-text in app.html:
           --wordplay-foreground is white in dark mode and measures 3.58:1 here,
           and the old --color-white link override measured 3.01:1 in light
           (#1216). The orange underline is what still marks a link. */
        color: var(--wordplay-hover-text);
        --wordplay-link-color: currentColor;
        --wordplay-link-underline-color: var(--color-orange);
    }

    .picture {
        display: inline-block;
        min-inline-size: 1.5em;
    }

    /* Bound the hint so a long sentence can't widen the menu or run past two lines. */
    .note-wrap {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        max-width: 20em;
    }

    .details {
        display: none;
        position: absolute;
        top: 0;
        inset-inline-start: 100%;
        margin-inline-end: auto;
        width: 15em;
        overflow-y: auto;
    }
</style>
