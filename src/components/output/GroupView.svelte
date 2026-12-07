<script lang="ts">
    import GroupView from '#components/output/GroupView.svelte';
    import getConceptName from '#locale/getConceptName.ts';
    import { get } from 'svelte/store';

    import OutputHandles from '#components/output/OutputHandles.svelte';
    import PhraseView from '#components/output/PhraseView.svelte';
    import ImageView from '#components/output/ImageView.svelte';
    import ShapeView from '#components/output/ShapeView.svelte';
    import moveOutputWithKey from '#components/output/keyboardMove.ts';
    import {
        getAnnouncer,
        getProject,
        getSelectedOutput,
        getStageGrid,
        getStageScene,
    } from '#components/project/Contexts.ts';
    import setKeyboardFocus from '#components/util/setKeyboardFocus.ts';
    import { DB, locales } from '#db/Database.ts';
    import Evaluate from '#nodes/Evaluate.ts';
    import type { Form } from '#output/Output/Shape/Form.ts';
    import Group from '#output/Output/Group.ts';
    import {
        PX_PER_METER,
        getColorCSS,
        getFaceCSS,
        getOpacityCSS,
        getSizeCSS,
        sizeToPx,
        toOutputTransform,
    } from '#output/Output/outputToCSS.ts';
    import Phrase from '#output/Output/Phrase.ts';
    import type Place from '#output/Place/Place.ts';
    import type RenderContext from '#output/RenderContext.ts';
    import Image from '#output/Output/Image.ts';
    import Shape from '#output/Output/Shape/Shape.ts';
    import Stage from '#output/Output/Stage.ts';
    import { untrack } from 'svelte';

    interface Props {
        group: Group | Stage;
        place: Place;
        focus: Place;
        viewport?: { width: number; height: number } | undefined;
        clip?: Form | undefined;
        interactive: boolean;
        parentAscent: number;
        context: RenderContext;
        editable: boolean;
        /** Whether the creator can select this output for inspection (edit or debug mode). */
        inspectable?: boolean;
        editing: boolean;
        // A frame counter, used to update aria-labels at a slower rate then visual updates.
        frame: number;
        /** Render flat (screen-fixed, no perspective/z) — used by the overlay/HUD layer. */
        flat?: boolean;
        children?: import('svelte').Snippet;
    }

    let {
        group,
        place,
        focus,
        viewport = undefined,
        clip = undefined,
        interactive,
        parentAscent,
        context,
        editable,
        inspectable = editable,
        editing,
        frame,
        flat = false,
        children,
    }: Props = $props();

    let root = $derived(viewport !== undefined);

    let selection = getSelectedOutput();
    let project = getProject();
    const announce = getAnnouncer();
    const grid = getStageGrid();
    const stageScene = getStageScene();

    // Compute a local context based on size and font.
    let localContext = $derived(group.getRenderContext(context));

    let empty = $derived(group.isEmpty());

    let layout = $derived(group.getLayout(localContext));

    // Filter out groups that are behind the focus
    // Sort by z to preserve rendering order
    let ordered = $derived(layout.places.sort(([, a], [, b]) => b.z - a.z));

    // When rendering the children, we need to convert the focus coordinate we were given
    // into this view's coordinate system so that the perspective rendering is in the right coordinates.
    let offsetFocus = $derived(focus.offset(place));

    // Gated on `inspectable && editing` (paused) so the highlight only shows when the
    // creator can select output and the view is stopped, consistent with PhraseView and ShapeView.
    let selected = $derived(
        inspectable &&
            editing &&
            group.value.creator instanceof Evaluate &&
            $project !== undefined &&
            selection?.includes(group.value.creator, $project),
    );

    // True only when this is the SOLE selected output (see PhraseView): handles and keyboard focus
    // apply to one output, and rendering handles for every output in a multi-selection makes their
    // shared focus state fight (infinite effect loop).
    let soleSelected = $derived(
        selected === true &&
            $project !== undefined &&
            selection?.getOutput($project).length === 1,
    );

    // The group element, bound so handle drags can measure its center.
    let view = $state<HTMLDivElement | undefined>(undefined);

    // The creator Evaluate (narrowed), passed to the shared handles.
    let creator = $derived(
        group.value.creator instanceof Evaluate
            ? group.value.creator
            : undefined,
    );

    // Focus the group div when it's the SOLE selection (so keyboard handle navigation works). Gated
    // on a single selection so a multi-select (e.g. Cmd/Ctrl+A) doesn't make every selected view race
    // to grab focus.
    // Also gated on the selection coming from the stage, so an editor caret that selects
    // output doesn't pull focus out of the editor.
    $effect(() => {
        if (soleSelected && !root && selection?.shouldTakeFocus() && view)
            setKeyboardFocus(view, 'Focused on selected group.');
    });

    // Move the selected group with the arrow keys (edit-mode-only: moving mutates the
    // program), so it can be repositioned with the keyboard alone — mirroring
    // PhraseView/ShapeView. The root group (the Stage) is never `selected`, so it won't
    // move. Alt+arrow is left for the stage's output-to-output focus navigation.
    function handleKeyDown(event: KeyboardEvent) {
        if (
            !selected ||
            !editable ||
            event.altKey ||
            $project === undefined ||
            creator === undefined
        )
            return;
        moveOutputWithKey(event, {
            db: DB,
            project: $project,
            creator,
            output: group,
            locales: $locales,
            scene: $stageScene,
            grid: $grid ?? false,
            selection,
            announce: $announce,
        });
    }

    // Seed the name once, synchronously, so this group is never an unnamed
    // role="group" — the frame-throttled updates below only run on an
    // interactive stage, leaving mini previews permanently unnamed, and even
    // an interactive stage has a first-paint window before frame advances.
    // Computing it per frame is what the throttle exists to avoid; once at
    // mount is cheap. Capturing the initial `group` is the intent: later
    // values flow through the effect below.
    // svelte-ignore state_referenced_locally
    let description: string | null = $state(
        group.description?.text ?? group.getDescription(get(locales)),
    );
    let lastFrame = $state(0);
    $effect(() => {
        if (group.description) description = group.description.text;
        else if (frame > untrack(() => lastFrame))
            description = group.getDescription($locales);
        lastFrame = frame;
    });
</script>

<!-- Always a group (not only when selectable): a role is required for
     aria-label/aria-roledescription to be legal ARIA on a div. -->
<div
    bind:this={view}
    role="group"
    aria-label={selected && !root
        ? `${description ?? ''} ${$locales.getPrimaryPlainText(
              (l) => l.ui.output.selectedSuffix,
          )}`.trim()
        : description}
    aria-roledescription={group instanceof Group
        ? $locales.getPrimaryPlainText((l) => getConceptName(l, 'group'))
        : $locales.getPrimaryPlainText((l) => getConceptName(l, 'stage'))}
    aria-hidden={empty ? 'true' : null}
    class="output group {group instanceof Group ? 'Group' : 'Stage'}"
    class:selected={selected && !root}
    class:background={group instanceof Group && group.background !== undefined}
    class:root
    tabIndex={!root && interactive && (group.selectable || editing) ? 0 : null}
    onkeydown={!root && interactive ? handleKeyDown : null}
    data-id={group.getHTMLID()}
    data-node-id={group.value.creator.id}
    data-name={group.getName()}
    data-selectable={group.selectable}
    style:width={sizeToPx(layout.width)}
    style:height={sizeToPx(layout.height)}
    style:font-family={group.face === undefined
        ? null
        : getFaceCSS(localContext.face)}
    style:font-size={getSizeCSS(localContext.size)}
    style:background={group instanceof Group
        ? group.background?.toCSS(localContext.adapting)
        : null}
    style:outline-color={group instanceof Group
        ? group.background?.toCSS(localContext.adapting)
        : null}
    style:color={getColorCSS(
        group.getFirstRestPose(),
        group.pose,
        localContext.adapting,
    )}
    style:opacity={getOpacityCSS(group.getFirstRestPose(), group.pose)}
    style:transform={toOutputTransform(
        group.getFirstRestPose(),
        group.pose,
        place,
        focus,
        parentAscent,
        {
            width: layout.width * PX_PER_METER,
            height: layout.height * PX_PER_METER,
            ascent: layout.height * PX_PER_METER,
            descent: 0,
        },
        viewport,
        flat,
    )}
    style:clip-path={clip ? clip.toCSSClip() : null}
>
    {@render children?.()}
    {#each ordered as [child, childPlace] (child.getName())}
        {#if child instanceof Phrase}
            <PhraseView
                phrase={child}
                place={childPlace}
                bubbleSide={layout.sides?.get(child)}
                focus={offsetFocus}
                {interactive}
                parentAscent={root ? 0 : layout.height}
                context={localContext}
                {editable}
                {inspectable}
                {editing}
                {frame}
                {flat}
            />
        {:else if child instanceof Shape}
            <ShapeView
                shape={child}
                place={childPlace}
                focus={offsetFocus}
                {interactive}
                parentAscent={root ? 0 : layout.height}
                context={localContext}
                {editable}
                {inspectable}
                {editing}
                {frame}
                {flat}
            />
        {:else if child instanceof Image}
            <ImageView
                image={child}
                place={childPlace}
                focus={offsetFocus}
                {interactive}
                parentAscent={root ? 0 : layout.height}
                context={localContext}
                {editable}
                {inspectable}
                {editing}
                {frame}
                {flat}
            />
        {:else if child instanceof Group || child instanceof Stage}
            <GroupView
                group={child}
                place={childPlace}
                focus={offsetFocus}
                parentAscent={root ? 0 : layout.height}
                {interactive}
                context={localContext}
                {editable}
                {inspectable}
                {editing}
                {frame}
                {flat}
            />
        {/if}
    {/each}
    {#if clip}
        <svg
            class="frame"
            role="presentation"
            width={clip.getWidth() * PX_PER_METER}
            height={clip.getHeight() * PX_PER_METER}
            xmlns="http://www.w3.org/2000/svg"
            style="transform: translate({clip.getLeft() *
                PX_PER_METER}px, {-clip.getTop() * PX_PER_METER}px)"
        >
            <path class="border" d={clip.toClipSVGPath(0, 0)} />
        </svg>
    {/if}
    <!-- Rotate/resize handles for a selected (non-root) group, only when editable since they mutate the program. -->
    {#if soleSelected && editable && !root && creator}
        <OutputHandles
            {creator}
            {view}
            selected={soleSelected}
            name={$locales.getPrimaryPlainText((l) =>
                getConceptName(l, 'group'),
            )}
            rotation={group.pose.rotation ?? 0}
            size={group.pose.scale ?? 1}
        />
    {/if}
</div>

<style>
    .group {
        position: absolute;
        /* physical: the output coordinate space's origin, which a transform then places from. */
        left: 0;
        top: 0;

        /* This disables translation around the center; we want to translate around the focus.*/
        transform-origin: 0 0;

        /* Inert unless editing or selectable, matching PhraseView and ShapeView: a
           group's box spans its children, so otherwise a Row over the scene would
           take every click meant for selectable output beneath it. */
        pointer-events: none;
    }

    :global(.editing) .group {
        pointer-events: all;
    }

    .group.background {
        outline-style: solid;
        outline-width: var(--wordplay-spacing-half);
    }

    .frame {
        pointer-events: none;
        touch-action: none;
    }

    path.border {
        fill: none;
        stroke: var(--wordplay-border-color);
        stroke-width: calc(2 * var(--wordplay-border-width));
    }

    .group[data-selectable='true'] {
        cursor: pointer;
        pointer-events: all;
    }

    /* A box-shadow focus ring, not a fill: a color change alone isn't a
       perceivable focus cue, and `outline` is taken — .group.background
       repurposes it to draw the group's background frame. Matches the
       editing-stage ring in OutputView, which uses the same treatment. */
    .group:focus {
        outline: none;
        box-shadow: 0 0 0 var(--wordplay-focus-width)
            var(--wordplay-focus-color);
    }
</style>
