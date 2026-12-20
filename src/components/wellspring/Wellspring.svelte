<script lang="ts">
    import Emoji from '#components/app/Emoji.svelte';
    import Subheader from '#components/app/Subheader.svelte';
    import ConceptPreview from '#components/concepts/ConceptPreview.svelte';
    import {
        canRecycleDraggedNode,
        getPaletteGroups,
        getPurposeIcons,
        isPaletteConcept,
        recycleDraggedNode,
    } from '#components/concepts/conceptGroups.ts';
    import {
        getAnnouncer,
        getConceptIndex,
        getDragged,
    } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import Mode from '#components/widgets/Mode.svelte';
    import Note from '#components/widgets/Note.svelte';
    import Sidebar from '#components/widgets/Sidebar.svelte';
    import TextField from '#components/widgets/TextField.svelte';
    import { Purpose, type PurposeType } from '#concepts/Purpose.ts';
    import {
        locales,
        Settings,
        wellspring,
        wellspringWidth,
    } from '#db/Database.ts';
    import type Project from '#db/projects/Project.ts';
    import {
        blankWhenOpened,
        isWellspringShown,
        type OpenedBlank,
        WELLSPRING_MAX_WIDTH,
        WELLSPRING_MIN_WIDTH,
    } from '#db/settings/WellspringSetting.ts';
    import { SEARCH_SYMBOL } from '#parser/Symbols.ts';
    import { debounced } from '#util/debounce.svelte.ts';

    interface Props {
        /** The project whose concepts the Wellspring offers and whose source a
         *  recycled node is removed from. */
        project: Project;
    }

    let { project }: Props = $props();

    const indexContext = getConceptIndex();
    let index = $derived(indexContext?.index);
    const dragged = getDragged();

    // Not state: only which project it was decided for, read back by the derivation.
    let opened: OpenedBlank | undefined = undefined;
    let isExpanded = $derived.by(() => {
        opened = blankWhenOpened(opened, project.getID(), () =>
            project
                .getSources()
                .every(
                    (source) =>
                        source.expression.expression.statements.length === 0,
                ),
        );
        return isWellspringShown($wellspring, opened.blank);
    });
    function toggle() {
        Settings.setShowWellspring(!isExpanded);
    }

    // --- Search -------------------------------------------------------------
    /** Fewest characters that actually run a search (matches the guide). */
    const MIN_QUERY_LENGTH = 3;
    let query = $state('');
    /** Debounced copy the search runs against, so fast typing doesn't search on
     *  every keystroke. */
    const debouncedQuery = debounced(() => query);
    /** A query is active (browse columns hidden) as soon as the field is
     *  non-empty; results only compute once it's long enough. */
    let queryActive = $derived(query.trim().length > 0);
    let results = $derived(
        debouncedQuery.current.trim().length >= MIN_QUERY_LENGTH
            ? index
                  ?.getQuery(debouncedQuery.current)
                  .filter(([concept]) => isPaletteConcept(concept))
            : undefined,
    );

    // --- Browse -------------------------------------------------------------
    let purpose = $state<PurposeType>(Purpose.Outputs);
    /** The same groups the guide shows for this purpose, as the palette shows
     *  them (see getPaletteGroups). */
    let groups = $derived(
        index ? getPaletteGroups(purpose, index, project) : [],
    );

    // --- Recycle bin --------------------------------------------------------
    let dragOverBin = $state(false);
    /** True while dragging a node the bin can't actually remove (a palette concept, or a removal that
     *  would be rejected for breaking the program). Computed once per drag, since the check runs
     *  analysis. Drives the no-drop cursor and suppresses the wiggle/highlight. */
    let cannotRecycle = $derived(
        $dragged !== undefined && !canRecycleDraggedNode(project, $dragged),
    );

    const announce = getAnnouncer();

    function handleBinPointerUp() {
        const nodes = $dragged;
        if (dragged) dragged.set(undefined);
        dragOverBin = false;
        if (nodes && canRecycleDraggedNode(project, nodes)) {
            recycleDraggedNode(project, nodes);
            // The editor's caret announcement is gated on its own actions, and
            // this isn't one of them, so the bin says what it took.
            const first = nodes[0];
            if (first !== undefined && announce && $announce)
                $announce(
                    'edit',
                    $locales.getLanguages()[0],
                    $locales
                        .concretize((l) => l.ui.edit.removed, {
                            node: first.getLabel($locales),
                        })
                        .toText(),
                );
        }
    }

    /**
     * Pressing a preview sets the dragged node, which makes the editor light up
     * every valid drop target. The editor only clears that on its own pointerup
     * (or window blur), so a press that releases back over the Wellspring — a
     * plain click on a preview, or a drag cancelled onto the sidebar — would
     * leave the highlights stuck. Clear the dragged node here. The recycle bin's
     * own handler runs first (it recycles, then clears), so this is a no-op when
     * the release lands on the bin.
     */
    function handleSectionPointerUp() {
        if (dragged && $dragged) dragged.set(undefined);
        dragOverBin = false;
    }
</script>

<!-- The shared sidebar shell owns the frame, resize, toggle, and tooltip. The
     search is the pinned header; the browse/results scroll; the recycle bin is
     the pinned footer. -->
<Sidebar
    side="start"
    expanded={isExpanded}
    {toggle}
    width={$wellspringWidth}
    min={WELLSPRING_MIN_WIDTH}
    max={WELLSPRING_MAX_WIDTH}
    commit={(width) => Settings.setWellspringWidth(width)}
    label={(l) => l.ui.wellspring.label}
    toggleLabel={(l) => l.ui.wellspring.button.toggle}
    onpointerup={handleSectionPointerUp}
>
    {#snippet header()}
        <div class="search">
            <TextField
                id="wellspring-search"
                placeholder={SEARCH_SYMBOL}
                description={(l) => l.ui.wellspring.field.search}
                bind:text={query}
                fill
            />
            {#if query.length > 0}
                <span class="clear">
                    <Button
                        tip={(l) => l.ui.wellspring.button.clear}
                        action={() => {
                            query = '';
                        }}
                        icon="✕"
                    />
                </span>
            {/if}
        </div>
    {/snippet}

    {#snippet expandedContent()}
        <div class="code-views">
            {#if queryActive}
                {#if results}
                    {#if results.length > 0}
                        <div class="results">
                            {#each results as [concept]}
                                <ConceptPreview
                                    {concept}
                                    describe={false}
                                    node={concept.getRepresentation(
                                        $locales,
                                        true,
                                    )}
                                />
                            {/each}
                        </div>
                    {:else}
                        <Note
                            ><LocalizedText
                                path={(l) => l.ui.docs.note.noMatches}
                            /></Note
                        >
                    {/if}
                {:else}
                    <Note
                        ><LocalizedText
                            path={(l) => l.ui.docs.note.keepTyping}
                        /></Note
                    >
                {/if}
            {:else}
                <div class="browse">
                    <!-- Sticky so the category chooser stays reachable while the
                         code views scroll. -->
                    <div class="modes">
                        <Mode
                            vertical
                            labeled={false}
                            modeLabels={false}
                            modes={(l) => l.ui.docs.mode.purpose}
                            choice={Object.keys(Purpose).indexOf(purpose)}
                            select={(choice) => {
                                const chosen = Object.values(Purpose)[choice];
                                if (chosen !== undefined) purpose = chosen;
                            }}
                            icons={getPurposeIcons(
                                $locales.getLocale().language,
                            )}
                        />
                    </div>
                    {#if groups.length === 0}
                        <Note
                            ><LocalizedText
                                path={(l) => l.ui.wellspring.empty}
                            /></Note
                        >
                    {:else}
                        <div class="groups">
                            <!-- Repeat the guide's per-purpose headers (not
                                 bars) for clarity and consistency. -->
                            {#each groups as group}
                                <Subheader
                                    compact
                                    text={(l) => group.header(l).header}
                                />
                                {#each group.concepts as concept}
                                    <ConceptPreview
                                        {concept}
                                        describe={false}
                                        node={concept.getRepresentation(
                                            $locales,
                                            true,
                                        )}
                                    />
                                {/each}
                            {/each}
                        </div>
                    {/if}
                </div>
            {/if}
        </div>
    {/snippet}

    {#snippet footer()}
        <!-- Drop a node dragged out of the editor anywhere in this pinned footer
             to delete it. The whole rectangle is the drop target; only the bin
             emoji inside reacts (wiggle + highlight). -->
        <div
            class="recycle-footer"
            class:rejected={cannotRecycle}
            role="button"
            tabindex="0"
            aria-label={$locales.getPrimaryPlainText(
                (l) => l.ui.wellspring.recycle,
            )}
            title={$locales.getPlainText((l) => l.ui.wellspring.recycle)}
            onpointerenter={() => {
                if ($dragged && !cannotRecycle) dragOverBin = true;
            }}
            onpointerleave={() => (dragOverBin = false)}
            onpointerup={handleBinPointerUp}
        >
            <div class="recycle" class:over={dragOverBin}>
                <Emoji text="🗑️" />
            </div>
        </div>
    {/snippet}
</Sidebar>

<style>
    .search {
        position: relative;
        display: block;
    }

    /* Pin the clear button to the inline-end of the search field. */
    .clear {
        position: absolute;
        inset-inline-end: var(--wordplay-spacing-half);
        top: 50%;
        transform: translateY(-50%);
    }

    /* The scrollable code-view area. Renders 20% smaller than the editor's font
       so more fits in a narrow sidebar (blocks size in em, so this scales them). */
    .code-views {
        font-size: 80%;
        /* The sidebar's scroll region clips horizontal overflow, so a code view flush against the
           inline-end edge loses its 1px border. Reserve one pixel so the border stays visible. */
        padding-inline-end: var(--wordplay-border-width);
    }

    .results,
    .groups {
        display: flex;
        flex-direction: column;
        align-items: start;
        gap: var(--wordplay-spacing);
    }

    .browse {
        display: flex;
        flex-direction: row;
        align-items: start;
        gap: var(--wordplay-spacing);
    }

    /* Keep the category chooser visible while the code views scroll past it. */
    .modes {
        position: sticky;
        top: 0;
        align-self: flex-start;
        z-index: 1;
        background: var(--wordplay-background);
    }

    .groups {
        flex: 1;
        min-width: 0;
    }

    /* Headers (e.g. "Arrangements", "Conversions") would overflow the narrow
       sidebar at their default size, so shrink them to the small font and let
       them wrap/break rather than clip. */
    .groups :global(h2) {
        font-size: var(--wordplay-small-font-size);
        white-space: normal;
        overflow-wrap: break-word;
    }

    /* In blocks mode the preview's `.node` wrapper falls back to an
       alternating-color background + padding (the inline-example styling), which
       double-wraps the block — the block already has its own border and
       background. Strip the wrapper chrome so only the block shows. */
    .code-views :global(.view .node) {
        background: none;
        padding-inline-start: 0;
        padding-inline-end: 0;
        /* Every entry is something to drag, so none is smaller than WCAG
           2.5.8's minimum pointer target. */
        min-inline-size: var(--wordplay-target-size);
        min-block-size: var(--wordplay-target-size);
    }

    /* A lone name, number, unit or type draws no block of its own, which left
       a target no bigger than its glyphs (#1484); frame it like a block. */
    .code-views :global(.view .node.chromeless) {
        padding: var(--wordplay-spacing-half);
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        border-radius: var(--wordplay-border-radius);
        background: var(--wordplay-background);
    }

    /* The footer pins to the block-end and is demarcated from the scrolling
       content above by a top border that spans the sidebar. The recycle bin
       itself stays a centered target so its hover/wiggle reads on the emoji. */
    /* The whole footer is the drop target. */
    .recycle-footer {
        margin-block-start: auto;
        align-self: stretch;
        /* Pull out past the section's padding so the border spans edge to edge. */
        margin-inline: calc(-1 * var(--wordplay-spacing));
        margin-block-end: calc(-1 * var(--wordplay-spacing));
        display: flex;
        justify-content: center;
        padding-block: var(--wordplay-spacing);
        border-block-start: solid var(--wordplay-border-width)
            var(--wordplay-border-color);
        cursor: pointer;
    }

    .recycle-footer:focus {
        outline: var(--wordplay-focus-width) solid var(--wordplay-focus-color);
        outline-offset: calc(-1 * var(--wordplay-focus-width));
    }

    /* Dragging a node the bin can't remove: show that dropping here won't do anything. */
    .recycle-footer.rejected {
        cursor: no-drop;
    }

    /* Only the bin emoji reacts to a drag over the footer. */
    .recycle {
        padding: var(--wordplay-spacing);
        border-radius: var(--wordplay-border-radius);
        font-size: var(--wordplay-large-font-size);
        transition: background-color calc(var(--animation-factor) * 100ms);
    }

    /* Drag-over feedback: highlight the background and wiggle on the rotation axis. */
    .recycle.over {
        background: var(--wordplay-hover);
        animation: wellspring-wiggle calc(var(--animation-factor) * 300ms)
            linear infinite;
    }

    @keyframes wellspring-wiggle {
        0% {
            transform: rotate(0deg);
        }
        25% {
            transform: rotate(-12deg);
        }
        75% {
            transform: rotate(12deg);
        }
        100% {
            transform: rotate(0deg);
        }
    }
</style>
