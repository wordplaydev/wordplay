<script lang="ts">
    import type { AppPath } from '#util/appPath.ts';
    import Annotations from '#components/annotations/Annotations.svelte';
    import EditableExample, {
        setExampleConceptIndex,
        setExampleKeyboardIdle,
    } from '#components/concepts/EditableExample.svelte.ts';
    import FloatingMenu from '#components/editor/menu/FloatingMenu.svelte';
    import type MenuInfo from '#edit/menu/Menu.ts';
    import OutputPreview from '#components/concepts/OutputPreview.svelte';
    import {
        makeExampleProject,
        makePreviewEvaluator,
    } from '#components/concepts/previewEvaluator.ts';
    import { toClipboard } from '#components/editor/commands/Clipboard.ts';
    import {
        StepBack,
        StepForward,
        StepToPresent,
        StepToStart,
        type CommandContext,
    } from '#components/editor/commands/Commands.ts';
    import Editor from '#components/editor/Editor.svelte';
    import {
        getConceptIndex,
        getExampleScope,
        setAnimatingNodes,
        setSoundingNodes,
        setConflicts,
        setEditors,
        setEvaluation,
        setProject,
        setProjectCommandContext,
        setSelectedOutput,
        type EditorState,
    } from '#components/project/Contexts.ts';
    import SelectedOutput from '#components/project/SelectedOutput.svelte.ts';
    import { getTinkerable, getUser } from '#components/project/Contexts.ts';
    import Button from '#components/widgets/Button.svelte';
    import CommandButton from '#components/widgets/CommandButton.svelte';
    import Mode from '#components/widgets/Mode.svelte';
    import { blocks, DB, locales, Settings } from '#db/Database.ts';
    import type Project from '#db/projects/Project.ts';
    import type Caret from '#edit/caret/Caret.ts';
    import Example from '#nodes/Example.ts';
    import type Node from '#nodes/Node.ts';
    import { ensureScratch } from '#db/projects/scratch.ts';
    import getPreferredSpaces from '#parser/getPreferredSpaces.ts';
    import openWindow from '#util/openWindow.ts';
    import { localePath, unlocalePath } from '#util/localeGoto.ts';
    import { page } from '$app/state';
    import { scratchIDFor } from '#db/projects/scratch.ts';
    import {
        PROJECT_MODE_EDIT,
        PROJECT_PARAM_FROM,
        PROJECT_PARAM_MODE,
    } from '../../routes/[[locale]]/project/constants';
    import type Spaces from '#parser/Spaces.ts';
    import {
        BLOCK_EDITING_SYMBOL,
        CONFIRM_SYMBOL,
        COPY_SYMBOL,
        REMIX_SYMBOL,
        TEXT_EDITING_SYMBOL,
    } from '#parser/Symbols.ts';
    import type Evaluator from '#runtime/Evaluator.ts';
    import { onMount, untrack } from 'svelte';
    import { writable } from 'svelte/store';

    interface Props {
        example: Example;
        spaces: Spaces;
        /** True if this example should show it's value. */
        evaluated: boolean;
    }

    let { example, spaces, evaluated }: Props = $props();

    /** Whether this example offers to open as an editable scratch project.
     *  True in the guide; false where an example is only being quoted. */
    const tinkerable = getTinkerable();
    const user = getUser();

    /**
     * Extra scope for this example, when the documentation around it supplies some — a
     * kit's page does, because its examples name the kit's own definitions. Unset
     * everywhere else, leaving the example self-contained as before.
     */
    const scopeContext = getExampleScope();
    let scope = $derived(scopeContext?.scope);

    /** Where the scratch project lives, known before the click so this can be a
     *  real link: the ID is derived from the code itself. `from` is what gets
     *  the reader back to the page they were reading. */
    let scratchLink = $derived.by(
        (): AppPath =>
            `/project/${scratchIDFor(code)}?${PROJECT_PARAM_MODE}=${PROJECT_MODE_EDIT}&${PROJECT_PARAM_FROM}=${encodeURIComponent(unlocalePath(page.url.pathname) + page.url.search)}`,
    );

    /** Whether the output preview is currently playing (vs. showing the static
     *  first frame). Examples start playing so their animations run on load
     *  rather than opening in a paused/stepping state. */
    let playing = $state(true);

    /** Whether the viewer has actually stepped. A paused example is otherwise a
     *  frozen first frame — 'edit', not 'debug' — so it reads as plain read-only
     *  code. Without this the Editor falls back to "paused means stepping" and
     *  every example shows inline intermediate values it was never asked for. */
    let stepped = $state(false);

    /** Whether the viewer pressed this example's own play control. That press is
     *  both the gesture browsers require before audio may start and what keeps a
     *  guide page full of examples from all sounding at once. */
    let soundPressed = $state(false);
    let copied = $state(false);
    let currentCaret: Caret | undefined = $state(undefined);
    let annotationsExpanded = $state(false);

    /** The code area element, and a high-water mark of its content height.
     *  Inline step values change each line's height as you step; locking the
     *  code to the tallest height seen (never shrinking) keeps the tools
     *  row — and its step buttons — from jumping as you click repeatedly.
     *  The floor is measured on the code alone: `.code` is stretched to the
     *  annotations beside it, so measuring it fed the row's height back into
     *  itself and an example grew a screen tall as soon as stepping opened them. */
    let codeEl: HTMLDivElement | undefined = $state(undefined);
    let codeContentEl: HTMLDivElement | undefined = $state(undefined);
    let codeFloor = $state(0);

    // The surrounding page's index, where this example is registered for dragging.
    let indexContext = getConceptIndex();
    let index = $derived(indexContext?.index);

    // Autocomplete and nearly every blocks control open this menu, which a
    // project would show; here the floating host does, with an index of the
    // example's own so its menus know what it defines.
    let menu: MenuInfo | undefined = $state(undefined);
    setExampleConceptIndex(
        () => project,
        () => $locales,
    );

    // Keep track of the last example so we can remove it when the example changes.
    // svelte-ignore state_referenced_locally
    let lastExample = $state(example);

    // Derive a project from the example. Project.make always returns a
    // Project, so this is never undefined.
    let original = $derived<Project>(
        makeExampleProject(
            'example',
            example.program,
            spaces,
            $locales.getLocales(),
            scope,
        ),
    );

    // The example can be edited in place; the project is its latest edit.
    const editableExample = new EditableExample(() => original);
    let project = $derived<Project>(editableExample.current ?? original);

    /** The example's code, as a creator would type it — including the scope's prelude,
     *  which is the borrow line that makes the rest of it resolve, and so is part of what
     *  a reader should copy rather than something to hide from them. Once edited, it is
     *  the edit, whose source already holds the prelude. */
    let code = $derived(
        editableExample.edited
            ? project.getMain().getCode().toString()
            : (scope === undefined ? '' : `${scope.prelude}\n`) +
                  example.program.toWordplay(
                      getPreferredSpaces(example.program),
                  ),
    );

    // Set a project context so we can do analysis and localization in the code example.
    let projectStore = writable<Project | undefined>(undefined);
    setProject(projectStore);
    $effect(() => {
        projectStore.set(project);
    });

    // Provide a conflicts context so the Editor can show conflict annotations.
    const conflictsStore = writable<
        ReturnType<Project['analyze']>['conflicts']
    >([]);
    setConflicts(conflictsStore);
    $effect(() => {
        conflictsStore.set(project ? project.analyze().conflicts : []);
    });

    // Build the evaluator in the given reactivity mode. It starts non-reactive
    // so the static first frame evaluates without claiming the mic/camera, and
    // is recreated reactive only when the creator presses play (see the $effect
    // below and makePreviewEvaluator's contract).
    function makeEvaluator(reactive: boolean): Evaluator {
        return makePreviewEvaluator(
            project,
            DB,
            $locales.getPreferredLocales(),
            reactive,
        );
    }

    // Eagerly construct the evaluator so we can populate the evaluation
    // context at script init, before child components mount. project is a
    // $derived that returns a Project synchronously here.
    // svelte-ignore state_referenced_locally
    let evaluator = $state<Evaluator>(makeEvaluator(false));

    // Isolate the evaluation and animating-nodes contexts from the parent
    // ProjectView. Without this, parent broadcasts (~60Hz while playing) and
    // parent stage animations would re-fire highlight/annotation effects in
    // every example mounted in the open guide tile.
    const evaluation = writable(getEvalContext());
    setEvaluation(evaluation);

    const animatingNodes = writable<Set<Node>>(new Set());
    setAnimatingNodes(animatingNodes);

    const soundingNodes = writable<Set<Node>>(new Set());
    setSoundingNodes(soundingNodes);

    // Isolate the keyboardEditIdle context too, so the example's typing state is
    // its own. Without this, typing in the parent's main editor flips its
    // keyboardEditIdle to Typing, and the example's Editor projectHighlights
    // effect clears the example's highlights until the parent returns to Idle.
    setExampleKeyboardIdle();

    // Isolate selection, editor map, and command context so the example is
    // independent from the parent ProjectView. The drag store is deliberately
    // *not* isolated: sharing the parent's store lets a creator drag nodes out of
    // the read-only example into the real editor using the Editor's own drag
    // mechanism (see `dragSource` below), which preserves caret selection. Editor's
    // read-only gates keep the example from being a drop target, so a parent drag
    // never affects it.
    setSelectedOutput(new SelectedOutput());
    setEditors(writable(new Map<string, EditorState>()));

    // Only allow dragging code out when the parent index is a real editable
    // project, not the read-only guide (mirrors ConceptPreview).
    const draggable = $derived(
        indexContext !== undefined && index?.project.getName() !== 'guide',
    );

    // Provide a minimal command context bound to this example's project and
    // evaluator. CommandButtons inside the example's Annotations consult this
    // for `command.active(...)`. Optional fields (toggleMenu, setFullscreen,
    // focusOrCycleTile, etc.) are left undefined — those are project-shell
    // actions that don't apply to a read-only example.
    let exampleCommandContext = $derived<CommandContext>({
        caret: currentCaret,
        editor: false,
        project,
        locales: $locales,
        // Depend on the evaluation store (refreshed on every evaluator
        // broadcast, including each step) so CommandButton `active` predicates
        // (isInPast/isAtBeginning) recompute as the user steps. Mirrors
        // ProjectView's command context.
        evaluator: $evaluation?.evaluator ?? evaluator,
        database: DB,
        dragging: false,
        blocks: $blocks,
        view: undefined,
        zoom: undefined,
    });
    // svelte-ignore state_referenced_locally
    let commandContextState = $state({ context: exampleCommandContext });
    setProjectCommandContext(commandContextState);
    $effect(() => {
        commandContextState.context = exampleCommandContext;
    });

    function getEvalContext() {
        return {
            evaluator,
            playing: evaluator.isPlaying(),
            step: evaluator.getCurrentStep(),
            stepIndex: evaluator.getStepIndex(),
            streams: evaluator.reactions,
            // Declare a mode so the Editor doesn't infer one from play state.
            mode: evaluator.isPlaying()
                ? ('play' as const)
                : stepped
                  ? ('debug' as const)
                  : ('edit' as const),
        };
    }

    function updateEvaluatorStores() {
        evaluation.set(getEvalContext());
    }

    // Wire the eager evaluator's store observer and seed the static first frame (no
    // auto-play). When `evaluated`, the OutputPreview below drives play/stop on this same
    // evaluator, so the Editor reflects play state. reset() handles project changes.
    // svelte-ignore state_referenced_locally
    evaluator.observe(updateEvaluatorStores);
    // svelte-ignore state_referenced_locally
    evaluator.getInitialValue();

    onMount(() => {
        return () => {
            // Remove the example from the index. We guard here because of a Svelte bug, which seems to change the prop to something else.
            if (example instanceof Example)
                index?.removeExample(example.program.expression);
            if (evaluator) {
                evaluator.stop();
                evaluator.ignore(updateEvaluatorStores);
            }
        };
    });

    function reset(hard: boolean) {
        // Don't create a new evaluator if the project is the same.
        if (!hard && evaluator && evaluator.project === project) return;

        // An edit revises the same project, and someone tinkering wants to see
        // the change play, not have the output stop on every keystroke.
        const revised = evaluator?.project.getID() === project.getID();

        evaluator?.ignore(updateEvaluatorStores);
        evaluator?.stop();

        if (project) {
            if (!revised) playing = false;
            evaluator = makeEvaluator(playing);
            evaluator.observe(updateEvaluatorStores);
            if (playing) evaluator.start();
            else evaluator.getInitialValue();
            updateEvaluatorStores();
        }
    }

    /** Reset when the project changes */
    $effect(() => {
        if (project) reset(false);
    });

    /** The evaluation context carries the mode, which `stepped` determines, but
     *  the context is only rebuilt on evaluator broadcasts — and entering step
     *  mode via a control that doesn't advance the evaluator (StepToPresent when
     *  already there) broadcasts nothing. Republish so the Editor sees it. */
    $effect(() => {
        stepped;
        untrack(updateEvaluatorStores);
    });

    /** Switch the evaluator's reactivity to match play state. The evaluator's
     *  `reactive` flag is immutable, so we recreate it: non-reactive shows the
     *  static first frame without starting streams (no mic/camera claim);
     *  reactive starts streams — and so claims native inputs like the camera —
     *  only once the creator presses play. Mirrors OutputPreview.recreateOwn.
     *  The body is untracked so broadcasting to observers (which touch reactive
     *  state) can't re-invalidate this effect; only `playing` is a dependency. */
    $effect(() => {
        const p = playing;
        untrack(() => {
            if (!project || evaluator.reactive === p) return;
            evaluator.ignore(updateEvaluatorStores);
            evaluator.stop();
            evaluator = makeEvaluator(p);
            evaluator.observe(updateEvaluatorStores);
            // Reactive: evaluate and start streams. Non-reactive: static frame.
            if (p) evaluator.start();
            else evaluator.getInitialValue();
            updateEvaluatorStores();
        });
    });

    /** Add the example to the index when it changes so it can be dragged */
    $effect(() => {
        if (index && lastExample !== example) {
            if (lastExample) {
                index.removeExample(lastExample.program.expression);
            }
            lastExample = example;
            index.addExample(example.program.expression);
        }
    });

    // Grow the code area's floor to the tallest content height seen so inline
    // step values can't shrink it (and jump the tools row) between steps.
    $effect(() => {
        const el = codeContentEl;
        if (el === undefined) return;
        const observer = new ResizeObserver(() => {
            if (el.offsetHeight > codeFloor) codeFloor = el.offsetHeight;
        });
        observer.observe(el);
        return () => observer.disconnect();
    });

    // Reset the floor when the example (or code layout) changes so a new,
    // shorter example isn't stuck at a previous height, and when play starts or
    // stops, since the floor is only there to hold still while stepping.
    $effect(() => {
        example;
        $blocks;
        playing;
        codeFloor = 0;
    });
</script>

<div class="container">
    <div class="example">
        <div class="code-panel" class:evaluated>
            <div class="code-row">
                <div class="code" bind:this={codeEl}>
                    <div
                        bind:this={codeContentEl}
                        style:min-height={codeFloor
                            ? `${codeFloor}px`
                            : undefined}
                    >
                        {#if project && evaluator}
                            <Editor
                                source={project.getMain()}
                                {project}
                                locale={null}
                                {evaluator}
                                autofocus={false}
                                editable={editableExample.editing}
                                requestEditable={editableExample.edit}
                                values={evaluated}
                                dragSource={draggable}
                                bind:caretSnapshot={currentCaret}
                                bind:menu
                            />
                            <FloatingMenu bind:menu scope={codeEl} />
                        {/if}
                    </div>
                </div>
                {#if project}
                    <Annotations
                        {project}
                        {evaluator}
                        source={project.getMain()}
                        sourceID=""
                        stepping={stepped}
                        conflicts={$conflictsStore}
                        caret={currentCaret}
                        expanded={annotationsExpanded}
                        onToggle={() =>
                            (annotationsExpanded = !annotationsExpanded)}
                    />
                {/if}
            </div>
            <div class="tools">
                <Button
                    tip={(l) => l.ui.project.button.copy.tip}
                    action={() => {
                        copied = true;
                        toClipboard(code);
                        setTimeout(() => (copied = false), 1000);
                    }}
                    icon={COPY_SYMBOL}
                    background={true}
                >
                    {#if copied}{CONFIRM_SYMBOL}{/if}</Button
                >

                {#if editableExample.edited}
                    <Button
                        tip={(l) => l.ui.project.button.revert}
                        action={editableExample.revert}
                        icon="↺"
                        background={true}
                    ></Button>
                {/if}

                {#if tinkerable}
                    <!-- Uses the remix glyph rather than a copy one: this makes
                         a copy you can change, which is what remixing already
                         means everywhere else on the site. -->
                    <Button
                        tip={(l) => l.ui.project.button.tinker.tip}
                        label={(l) => l.ui.project.button.tinker.label}
                        action={() => {
                            // Everything before the window opens must be
                            // synchronous: a popup blocker rejects a window
                            // opened after an await. The projects database is
                            // already loaded here — the guide warms it on
                            // mount — and if it somehow isn't, the link still
                            // opens and the project route makes it.
                            // openWindow opens a blank window inside this
                            // gesture and navigates it when the promise
                            // settles, so nothing here has to be synchronous.
                            // That matters twice: the projects database may
                            // not have loaded yet, and nothing downstream
                            // creates the scratch project if it hasn't — and
                            // the new window reads the project out of
                            // IndexedDB, so it must not get there first.
                            openWindow(
                                localePath(scratchLink),
                                DB.loadProjects().then(
                                    (projects) =>
                                        ensureScratch(
                                            projects,
                                            code,
                                            $locales.getLocales(),
                                            $user?.uid ?? null,
                                        ).saved,
                                ),
                            );
                        }}
                        icon={REMIX_SYMBOL}
                        background={true}
                    ></Button>
                {/if}

                <Mode
                    icons={[TEXT_EDITING_SYMBOL, BLOCK_EDITING_SYMBOL]}
                    modes={(l) => l.ui.dialog.settings.mode.blocks}
                    choice={$blocks ? 1 : 0}
                    select={(mode) => Settings.setBlocks(mode === 1)}
                    labeled={false}
                    modeLabels={false}
                />
                {#if evaluated && evaluator}
                    <!-- Play/pause drives the local `playing` state (not
                         evaluator.play/pause) so the reactive-recreate effect
                         governs streams. Step controls act on the paused,
                         non-reactive evaluator (seeded to completion, so it
                         holds the full step history). -->
                    <Button
                        tip={(l) =>
                            playing
                                ? l.ui.timeline.button.reset
                                : l.ui.timeline.button.play}
                        icon={playing ? '⏹' : '▶'}
                        background={true}
                        action={() => {
                            playing = !playing;
                            // A real press is the gesture browsers require
                            // before audio may start.
                            soundPressed = playing;
                            // Playing leaves the debugger; stopping returns to a
                            // frozen frame rather than a step-through.
                            stepped = false;
                        }}
                    ></Button>
                    {#if !playing}
                        <!-- Using a step control is what puts this example in
                             debug mode, and therefore what makes inline values
                             appear. Capture the press here rather than in each
                             CommandButton, which dispatches the command itself. -->
                        <div
                            class="steps"
                            onclickcapture={() => (stepped = true)}
                        >
                            <CommandButton command={StepToStart} background />
                            <CommandButton command={StepBack} background />
                            <CommandButton command={StepForward} background />
                            <CommandButton command={StepToPresent} background />
                        </div>
                    {/if}
                {/if}
            </div>
        </div>
        {#if evaluated && project && evaluator}
            <div class="value">
                <OutputPreview
                    {project}
                    {evaluator}
                    {playing}
                    control={false}
                    sound={soundPressed}
                    onPlay={() => (playing = true)}
                    onStop={() => {
                        playing = false;
                        // Another preview took over playback, so this one is no
                        // longer permitted to sound.
                        soundPressed = false;
                    }}
                />
            </div>
        {/if}
    </div>
</div>

<style>
    .container {
        display: flex;
        flex-direction: column;
        container-type: inline-size;
        /* Inline-size containment hides the children's intrinsic size from
           ancestors that size via fit-content (e.g. chat bubbles). Provide a
           fallback so those ancestors can still grow to show the example. */
        contain-intrinsic-inline-size: auto 30em;
    }

    .value {
        /* The output preview keeps a 4em floor; when the row can't fit the
           code plus a 4em-wide preview, it wraps to the next line (full
           width) instead of shrinking into an unreadable sliver. */
        flex: 1 1 4em;
        min-width: 4em;
        max-width: 30em;
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing);
    }

    .example {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        align-items: stretch;
        gap: var(--wordplay-spacing);
    }

    .code-panel {
        display: flex;
        flex-direction: column;
        /* Keep the editor readable: it never shrinks below 10em, and once the
           row can't fit a 10em editor plus the 4em preview, the preview wraps
           to the next line (full width) so the editor keeps its width. Wide
           code scrolls inside `.code` (overflow: auto) rather than forcing the
           panel wider. */
        flex: 1 1 60%;
        min-width: 20em;
    }

    .code-panel.evaluated {
        border-radius: var(--wordplay-border-radius);
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        border-top: none;
        overflow: hidden;
    }

    .code-row {
        border-radius: var(--wordplay-border-radius);
        border-top: var(--wordplay-border-width) solid
            var(--wordplay-border-color);
        border-bottom: var(--wordplay-border-width) solid
            var(--wordplay-border-color);
        border-bottom: none;
        display: flex;
        flex-direction: row;
        align-items: stretch;
    }

    /* Annotations sets height: 100% on its <section>, which doesn't
       resolve against this auto-sized .code-row. Switch to auto so
       align-items: stretch fills the row height instead. */
    .code-row :global(section[data-uiid='conflict']) {
        height: auto;
    }

    .code {
        min-width: 0;
        flex: 1;
    }

    .code-panel.evaluated .code {
        padding: var(--wordplay-spacing);
        overflow: auto;
        white-space: nowrap;
    }

    /* Allow iOS horizontal scroll by overriding the touch-action: none set deep in ConceptPreview */
    .code-panel.evaluated :global(.view),
    .code-panel.evaluated :global(.node) {
        touch-action: pan-x;
    }

    .tools {
        display: flex;
        flex-direction: row;
        justify-content: start;
        gap: var(--wordplay-spacing);
        padding: var(--wordplay-spacing);
        border-top: var(--wordplay-border-width) solid
            var(--wordplay-border-color);
    }

    /* The step controls are grouped only so their presses can be observed;
       the group lays out exactly as the buttons did on their own. */
    .steps {
        display: contents;
    }
</style>
