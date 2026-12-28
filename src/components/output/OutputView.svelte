<script lang="ts">
    import Fonts from '#basis/faces/Fonts.ts';
    import Emoji from '#components/app/Emoji.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import Speech from '#components/lore/Speech.svelte';
    import {
        resizedOutput,
        resizeIsIncremental,
        rotatedOutput,
    } from '#components/output/editHandles.ts';
    import type { GateBlock, GateWarning } from '#components/output/gate.ts';
    import SensorMonitor from '#components/output/SensorMonitor.svelte';
    import MicroBitLightsView from '#components/output/MicroBitLightsView.svelte';
    import { SensorPanelStack } from '#components/output/SensorPanelStack.svelte.ts';
    import StageView from '#components/output/StageView.svelte';
    import StartGate from '#components/output/StartGate.svelte';
    import {
        DOMRectCenter,
        DOMRectDistance,
    } from '#components/output/utilities.ts';
    import { shouldSample } from '#components/output/drawing.ts';
    import { withMovedPathPoint } from '#edit/output/editShape.ts';
    import { SnapIncrement } from '#components/output/snap.ts';
    import moveOutput from '#components/palette/editOutput.ts';
    import {
        commitInsertion,
        insertDrawnPath,
    } from '#components/palette/insertOutput.ts';
    import {
        getAnnouncer,
        getConceptIndex,
        getEvaluation,
        getKeyboardEditIdle,
        getPaletteOpen,
        getRevealPalette,
        getSelectedOutput,
        getSoundingNodes,
        IdleKind,
        setSensorPanelStack,
        setStageGrid,
        getDrawing,
        getStageScene,
        setStageScene,
    } from '#components/project/Contexts.ts';
    import type Node from '#nodes/Node.ts';
    import { soundingNotes } from '#output/Music/sounding.ts';
    import setKeyboardFocus from '#components/util/setKeyboardFocus.ts';
    import ValueExportButton from '#components/values/ValueExportButton.svelte';
    import ValueView from '#components/values/ValueView.svelte';
    import { default as ButtonUI } from '#components/widgets/Button.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    // Named to avoid colliding with the Button input stream imported below.
    import ButtonWidget from '#components/widgets/Button.svelte';
    import Note from '#components/widgets/Note.svelte';
    import TextField from '#components/widgets/TextField.svelte';
    import {
        adaptingOutput,
        animationFactor,
        DB,
        locales,
        voice,
    } from '#db/Database.ts';
    import { removeOutput } from '#components/palette/insertOutput.ts';
    import { Projects } from '#db/projects/Projects.ts';
    import type Project from '#db/projects/Project.ts';
    import Button from '#input/Button/Button.ts';
    import Camera from '#input/Camera/Camera.ts';
    import Chat from '#input/Chat/Chat.ts';
    import Choice from '#input/Choice/Choice.ts';
    import Face from '#input/Face/Face.ts';
    import { prefetch as prefetchFace } from '#input/Face/FaceLandmarker.ts';
    import { faceLandmarkerStatus } from '#input/Face/FaceLandmarkerLoader.svelte.ts';
    import Hand from '#input/Hand/Hand.ts';
    import { prefetch as prefetchHand } from '#input/Hand/HandLandmarker.ts';
    import { handLandmarkerStatus } from '#input/Hand/HandLandmarkerLoader.svelte.ts';
    import Key from '#input/Key/Key.ts';
    import analyzeProjectKeys from '#input/Key/analyzeProjectKeys.ts';
    import KeyPadView from '#components/output/KeyPadView.svelte';
    import { TouchSupported } from '#components/util/TouchSupported.ts';
    import { prefetch as prefetchObjects } from '#input/Objects/ObjectDetector.ts';
    import { objectDetectorStatus } from '#input/Objects/ObjectDetectorLoader.svelte.ts';
    import Objects from '#input/Objects/Objects.ts';
    import {
        ConsentState,
        consent,
        denyConsent,
        getBrowserFamily,
        grantConsent,
        queryPermission,
        requestAccess,
        watchPermission,
        type BrowserFamily,
        type PermissionName,
    } from '#input/permissions.ts';
    import {
        connectMicroBit,
        declineMicroBit,
        MicroBitAskedStore,
        MicroBitDeclinedStore,
        MicroBitDroppedStore,
        MicroBitStatusStore,
        MicroBitLinkingStore,
        prepareMicroBit,
        showMicroBitLights,
    } from '#input/MicroBit/MicroBitSource.ts';
    import Pitch from '#input/Pitch/Pitch.ts';
    import Placement from '#input/Placement/Placement.ts';
    import Pointer from '#input/Pointer/Pointer.ts';
    import SpeechStream from '#input/Speech/Speech.ts';
    import Volume from '#input/Volume/Volume.ts';
    import concretize from '#locale/concretize.ts';
    import { toBCP47 } from '#locale/Locale.ts';
    import sayUtterances from '#output/Speech/sayUtterances.ts';
    import getConceptName from '#locale/getConceptName.ts';
    import type LocaleText from '#locale/LocaleText.ts';
    import Evaluate from '#nodes/Evaluate.ts';
    import { describeColorLocalized } from '#output/Color/BasicColors.ts';
    import { backgroundInvitesAdaptation } from '#output/Color/adapt.ts';
    import Color, { toColor } from '#output/Color/Color.ts';
    import {
        PX_PER_METER,
        rootScale,
        screenToStage,
    } from '#output/Output/outputToCSS.ts';
    import Say from '#output/Output/Say.ts';
    import { shouldDuckMusic } from '#output/Music/ducking.ts';
    import speech, { SaySource } from '#output/Speech/speech.ts';
    import Caption from '#components/output/Caption.svelte';
    import { musicVisualization } from '#db/Database.ts';
    import { musicFloorHeight } from '#db/settings/MusicSettings.ts';
    import { acquireMusicPlayer } from '#output/Music/players.ts';
    import { isPreviewing } from '#output/Music/previewPlayer.ts';
    import samples from '#output/Music/InstrumentSamples.ts';
    import { instrumentSamplesStatus } from '#output/Music/instrumentSamplesStatus.svelte.ts';
    import type { OutlineStatus } from '#output/physics/Physics.ts';
    import { toInstrumentKey } from '#output/Music/instruments.ts';
    import referencedInstruments, {
        instrumentBinds,
    } from '#output/Music/referencedInstruments.ts';
    import type Source from '#nodes/Source.ts';
    import {
        musicInstruments,
        musicReady,
        type MusicData,
    } from '#output/Music/musicData.ts';
    import { missedReplays } from '#output/Music/missedReplays.ts';
    import projectReplaysMusic from '#output/Music/replayBinding.ts';
    import type Music from '#output/Music/Music.ts';
    import { stagePoseMusic } from '#output/animation/poseMusic.ts';
    import { onPoseMusic } from '#output/animation/poseMusicEvents.ts';
    import audio, { musicSuspended } from '#output/Music/MusicAudio.ts';
    import { musicDucking, musicVolume } from '#db/Database.ts';
    import { NameGenerator, toStage } from '#output/Output/Stage.ts';
    import { toOutput } from '#output/Output/toOutput.ts';
    import { getOrCreatePlace } from '#output/Place/getOrCreatePlace.ts';
    import exceedsMoveThreshold from '#components/output/moveThreshold.ts';
    import resolveAcrossProjects from '#db/projects/resolveAcrossProjects.ts';
    import {
        getAlignmentTargetsForCreator,
        type AlignmentTargets,
    } from '#components/output/alignmentTargets.ts';
    import {
        SnapTolerancePixels,
        boxAt,
        offsetGuide,
        sameGuides,
        snapPlace,
    } from '#components/output/snap.ts';
    import describeMove from '#components/output/snapDescription.ts';
    import { shapeYOffset } from '#components/output/keyboardMove.ts';
    import Place, { createPlace } from '#output/Place/Place.ts';
    import { PAUSE_SYMBOL } from '#parser/Symbols.ts';
    import type Evaluator from '#runtime/Evaluator.ts';
    import BoolValue from '#values/BoolValue.ts';
    import describeValueChange, {
        renderValueForSpeech,
    } from '#values/describeChange.ts';
    import ExceptionValue from '#values/ExceptionValue.ts';
    import NoneValue from '#values/NoneValue.ts';
    import NumberValue from '#values/NumberValue.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';
    import PermissionException from '#values/PermissionException.ts';
    import StructureValue from '#values/StructureValue.ts';
    import TextValue from '#values/TextValue.ts';
    import type Value from '#values/Value.ts';
    import { must } from '#util/nullable.ts';
    import { onDestroy, untrack } from 'svelte';
    import { writable } from 'svelte/store';
    import type { OutputInfoSet } from '#output/animation/Animator.ts';

    interface Props {
        project: Project;
        evaluator: Evaluator;
        value: Value | undefined;
        /** The source whose value this is showing. Without it a stage cannot
         * recover evaluations that happened and were overwritten inside a single
         * frame, so a @Music.replay raised by one of them is never delivered.
         * Hosts must pass the same source they read `value` from. */
        source?: Source | undefined;
        editable: boolean;
        /** Whether output can be selected (for inspection or palette editing). Defaults to
         * editable; ProjectView passes it separately so debug mode can select without editing. */
        selectable?: boolean;
        fit?: boolean;
        grid?: boolean;
        mini?: boolean;
        /** Whether this surface may make sound. The main project stage and the
         *  tutorial do; docs examples and previews stay silent until the viewer
         *  presses their own play control, so opening a page of examples never
         *  starts a chorus. */
        sound?: boolean;
        /** Show a large pause glyph over the stage while not playing. Only the main
         *  project stage sets this; previews and the tutorial keep it off. */
        pauseOverlay?: boolean;
        background?: Color | string | null;
        /** Whether to process mouse wheel events without the shift key. Useful to disable for examples embedded in scrollable pages. */
        wheel?: boolean;
        /** Reflects whether the current stage value has an explicit place set. */
        hasStagePlace?: boolean;
        /** Reflects whether the audience has panned or zoomed away from the base focus. */
        focusAdjusted?: boolean;
        /** The audience's zoom, as a ratio of the base camera's scale; 1 is the base. */
        zoom?: number;
        /** Whether to blur the output while the user is typing in the project's editor. True for the main stage; false for embedded examples that are unaffected by the user's typing. */
        blurOnTyping?: boolean;
        /** Called when the viewer clicks Retry after a PermissionException. The host should restart the evaluator so failed streams can re-attempt getUserMedia. */
        onretry?: () => void;
        /** Content warnings the viewer must acknowledge before the project plays
         *  (moderation, photosensitivity). Empty for previews and the tutorial. */
        warnings?: GateWarning[];
        /** Reasons the content is blocked entirely (moderation blocks). */
        blocks?: GateBlock[];
        /** Called when the viewer acknowledges the content warnings via the gate. */
        onacknowledge?: () => void;
    }

    let {
        project,
        evaluator,
        value,
        source = undefined,
        editable,
        selectable = editable,
        fit = $bindable(true),
        grid = $bindable(false),
        mini = false,
        sound = true,
        pauseOverlay = false,
        background = $bindable(null),
        wheel = true,
        hasStagePlace = $bindable(false),
        focusAdjusted = $bindable(false),
        zoom = $bindable(1),
        blurOnTyping = true,
        onretry = undefined,
        warnings = [],
        blocks = [],
        onacknowledge = undefined,
    }: Props = $props();

    /** Whether the audience's own pan or zoom has left nothing on the stage, reported by
     *  StageView. Local rather than a prop: the way back belongs beside the stage, not in
     *  the toolbar. */
    let contentHidden = $state(false);

    let indexContext = getConceptIndex();
    let index = $derived(indexContext?.index);

    const evaluation = getEvaluation();
    const keyboardEditIdle = getKeyboardEditIdle();
    const selection = getSelectedOutput();
    const announce = getAnnouncer();
    const revealPalette = getRevealPalette();
    const paletteOpen = getPaletteOpen();

    /** Selecting output, and all the chrome that explains a selection, belong to the palette:
     *  with it closed the stage renders clean and nothing on it is selectable. Double-click and
     *  Enter are the exceptions — they open the palette, so they stay on `selectable`. */
    let inspecting = $derived(selectable && ($paletteOpen ?? false));

    // Instantiate the sensor panel stack coordinator for this OutputView instance
    const sensorPanelStack = new SensorPanelStack();
    setSensorPanelStack(sensorPanelStack);

    // Publish the grid toggle to the output views below, which own the arrow-key
    // move and so need to know whether it snaps to the grid (#117).
    // svelte-ignore state_referenced_locally
    const gridOn = writable(grid);
    setStageGrid(gridOn);
    $effect(() => {
        gridOn.set(grid);
    });

    // The channel StageView publishes the stage's layout on, so this view's
    // pointer drag and the output views' arrow keys read the same scene (#117).
    // Created by ProjectView, which the palette is also under — it places new
    // output clear of what's already there. Falls back to a channel of this
    // view's own outside a ProjectView (doc examples, previews).
    const inheritedScene = getStageScene();
    const drawing = getDrawing();
    const stageScene =
        inheritedScene ??
        writable<(() => OutputInfoSet) | undefined>(undefined);
    if (inheritedScene === undefined) setStageScene(stageScene);

    let ignored = $state(false);
    let valueView = $state<HTMLElement | undefined>();

    /**
     * A screen-space drag, in stage metres, for an output's own element.
     *
     * Every transform up the chain, not just the element's own: the camera's zoom lives on an
     * ancestor, so reading only the shape's transform undoes its scale and rotation but leaves
     * the zoom in, and a dragged point crawls behind the pointer. Only the linear part matters
     * for a delta, and transform-origin doesn't affect that.
     */
    function toStageDelta(element: HTMLElement, dx: number, dy: number) {
        let matrix = new DOMMatrix();
        for (
            let at: HTMLElement | null = element;
            at !== null;
            at = at.parentElement
        ) {
            const transform = getComputedStyle(at).transform;
            if (transform && transform !== 'none')
                matrix = new DOMMatrix(transform).multiply(matrix);
        }
        const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
        if (determinant === 0) return undefined;
        return {
            x: (matrix.d * dx - matrix.c * dy) / determinant / PX_PER_METER,
            // The stage is y-up and the screen is y-down.
            y: -((-matrix.b * dx + matrix.a * dy) / determinant) / PX_PER_METER,
        };
    }

    // The continuous rotate/size handle drag is owned HERE, on the stable stage view — not in the
    // per-output handle component, which re-mounts on every Projects.revise() (GroupView keys by
    // creator id) and would gap its listeners mid-drag. Gated on the steady `dragging` flag so it
    // attaches once per gesture; on each move it re-resolves the dragged output from the live
    // selection (robust to re-mount) and pivots on the center captured at gesture start.
    $effect(() => {
        if (!selection?.dragging) return;

        // Coalesce pointermove to at most one revise per animation frame, always applying the LATEST
        // pointer position. A handle drag's revise drives the whole edit pipeline (evaluator + Editor
        // + Palette), so processing every raw pointermove (often faster than the frame rate) backs up
        // the main thread. rAF keeps the stage frame-synced (unlike a debounce timer, which would lag
        // the pointer). Modeled on Evaluator.later()'s rAF use.
        let pendingMove: PointerEvent | undefined;
        let frame: number | undefined;

        function schedule(event: PointerEvent) {
            pendingMove = event;
            if (frame !== undefined) return;
            frame = requestAnimationFrame(() => {
                frame = undefined;
                const event = pendingMove;
                pendingMove = undefined;
                if (event) applyMove(event);
            });
        }

        function applyMove(event: PointerEvent) {
            // Re-resolve the dragged output from the live selection each frame (robust to the view
            // re-mounting), and use the gesture's CAPTURED center — never re-query the DOM element,
            // whose data-node-id lags $project by one evaluation and would freeze the gesture.
            const output = selection?.getOutput(project)[0];
            if (output === undefined) return;
            const context = project.getNodeContext(output);

            const rotating = selection?.rotationDragging;
            const sizing = selection?.sizeDragging;
            const movingPoint = selection?.pointDragging;
            if (movingPoint) {
                // A path's point, dragged. The delta is converted through the shape's whole
                // accumulated transform, so the camera's zoom, the shape's own scale, its
                // rotation and its flips are all undone at once — a point on a turned path
                // follows the pointer rather than sliding off at an angle.
                const context2 = project.getNodeContext(output);
                const form = output.getInput(
                    // The basis declares Shape's form input.
                    must(
                        project.shares.output.Shape.inputs[0],
                        "Shape's form input",
                    ),
                    context2,
                );
                const element = valueView?.querySelector(
                    `[data-node-id="${output.id}"]`,
                );
                const delta =
                    element instanceof HTMLElement
                        ? toStageDelta(
                              element,
                              event.clientX - movingPoint.startX,
                              event.clientY - movingPoint.startY,
                          )
                        : undefined;
                if (form instanceof Evaluate && delta !== undefined) {
                    const next = withMovedPathPoint(
                        project,
                        form,
                        context2,
                        movingPoint.index,
                        {
                            x:
                                Math.round(
                                    (movingPoint.from.x + delta.x) * 100,
                                ) / 100,
                            y:
                                Math.round(
                                    (movingPoint.from.y + delta.y) * 100,
                                ) / 100,
                        },
                    );
                    const revised =
                        next === undefined
                            ? undefined
                            : output.withBindAs(
                                  must(
                                      project.shares.output.Shape.inputs[0],
                                      "Shape's form input",
                                  ),
                                  next,
                                  context2,
                              );
                    // The same no-op guard the two gestures below use: a revise that changes
                    // no value still mints node ids, and the stale ids leave the output stuck.
                    if (revised && !revised.isEqualTo(output))
                        Projects.revise(project, [[output, revised]]);
                }
            } else if (rotating) {
                const angle =
                    Math.atan2(
                        event.clientY - rotating.cy,
                        event.clientX - rotating.cx,
                    ) *
                    (180 / Math.PI);
                const next = rotatedOutput(
                    project,
                    output,
                    context,
                    rotating.startDegrees + (angle - rotating.startAngle),
                );
                // Skip a revise that wouldn't change the output's VALUE. rotatedOutput rounds to
                // whole degrees but always mints new node ids, so an unchanged frame produces a
                // structurally-equal project. Project.equals() (used by ProjectView to decide
                // whether to rebuild the evaluator) would then skip the rebuild, leaving the
                // rendered value's node ids stale relative to $project — which makes the on-stage
                // output unclickable and the handle vanish (it can't match the selection). Moving
                // never hits this because its position changes every frame.
                if (next && !next.isEqualTo(output))
                    Projects.revise(project, [[output, next]]);
            } else if (sizing && sizing.startDistance !== 0) {
                const distance = Math.hypot(
                    event.clientY - sizing.cy,
                    event.clientX - sizing.cx,
                );
                const next = resizedOutput(
                    project,
                    output,
                    context,
                    distance / sizing.startDistance,
                    sizing.startSize,
                );
                // Same no-op guard as rotation above: only revise (and advance the incremental
                // reference distance) when the value actually changes, or the stale-id desync
                // leaves the output stuck.
                if (next && !next.isEqualTo(output)) {
                    Projects.revise(project, [[output, next]]);
                    // A Shape scales its form per frame, so advance the reference distance;
                    // Phrase/Group resize absolutely from the fixed start distance.
                    if (resizeIsIncremental(project, output, context))
                        selection?.advanceSizing(distance);
                }
            }
        }

        // The gesture END (pointerup/pointercancel) is owned by OutputHandles, which registers it
        // synchronously on pointerdown so a quick release can't beat an async effect. This effect
        // owns only the continuous MOVE; its cleanup removes the listener when `dragging` clears.
        window.addEventListener('pointermove', schedule);
        return () => {
            window.removeEventListener('pointermove', schedule);
            if (frame !== undefined) cancelAnimationFrame(frame);
            pendingMove = undefined;
        };
    });

    /** The state of dragging the adjusted focus. A location or nothing. */
    let drag = $state<
        | {
              startPlace: Place;
              /** The audience's pan/zoom when the drag began, so a pan can anchor on it. */
              startOffset: { x: number; y: number; zoom: number } | undefined;
              left: number;
              top: number;
          }
        | undefined
    >();

    /** Whether this press has travelled far enough to be a move rather than a click.
     *  Latched for the gesture: re-testing every event would stall the move whenever
     *  the pointer wandered back near where it started. See moveThreshold.ts for why
     *  a click without this commits a real edit. */
    let movingOutput = $state(false);

    // Coalesce body-move revises to one per animation frame (like the handle drag above). Each move
    // revise drives the whole edit pipeline, so applying every raw pointermove backs up the main
    // thread. We store the latest target place and flush it once per frame; on release we flush
    // synchronously so the final position is never dropped. Only the MOVE path is throttled — pan,
    // pinch, painting, and Pointer-stream updates stay synchronous (handled in handlePointerMove).
    let pendingMoveTarget: { x: number; y: number } | undefined;
    let moveFrame: number | undefined;

    function scheduleMove(x: number, y: number) {
        pendingMoveTarget = { x, y };
        if (moveFrame !== undefined) return;
        moveFrame = requestAnimationFrame(() => {
            moveFrame = undefined;
            flushMove();
        });
    }

    /**
     * Commit the stroke in progress, if there is one worth committing.
     *
     * This is the only place a drawn path reaches the program: one revision for a whole stroke,
     * where the painting feature this replaces committed one per sample. Selecting what was
     * drawn matches every other way of adding output, so its properties are there to edit
     * without having to go and find it.
     */
    /**
     * What releasing the pointer does while drawing: a drag has swept a whole stroke and ends
     * it, while a click has placed one more point on a stroke that stays open until Enter or
     * Escape ends it (#167 asks for both ways of building a path).
     */
    function endPointerStroke() {
        if (drawing === undefined || !drawing.armed || !editable) return;
        if (drawing.dragging) commitStroke();
        else if (drawing.pressed !== undefined) {
            drawing.add(drawing.pressed);
            drawing.clearPress();
            announcePoints();
        }
    }

    /** Say how many points the open stroke has, and where the last one went — the count alone
     *  would be the same words twice running once a path is long. */
    function announcePoints() {
        if (drawing === undefined || announce === undefined || !$announce)
            return;
        const last = drawing.points.at(-1);
        if (last === undefined) return;
        $announce(
            'selection',
            $locales.getLanguages()[0],
            $locales
                .concretize((l) => l.ui.output.drawing, {
                    count: drawing.points.length,
                    place: `${last.x}m ${last.y}m`,
                })
                .toText(),
        );
    }

    /** Say where the drawing cursor is now. The coordinate is what varies between two presses
     *  of the same arrow, so it is what rides along; "moved right" would be heard once. */
    function announceCursor() {
        if (drawing === undefined || announce === undefined || !$announce)
            return;
        $announce(
            'caret',
            $locales.getLanguages()[0],
            `${drawing.cursor.x}m ${drawing.cursor.y}m`,
        );
    }

    function commitStroke() {
        if (drawing === undefined || !drawing.armed || !editable) return;
        const points = drawing.finish();
        if (points === undefined) return;
        const insertion = insertDrawnPath(project, $locales, points);
        if (insertion === undefined) return;
        const revised = commitInsertion(DB, insertion);
        selection?.setPaths(revised, [insertion.node], 'output');
        if (announce && $announce)
            $announce(
                'selection',
                $locales.getLanguages()[0],
                $locales
                    .concretize((l) => l.ui.output.drew, {
                        count: points.length,
                    })
                    .toText(),
            );
    }

    function flushMove() {
        const target = pendingMoveTarget;
        pendingMoveTarget = undefined;
        if (target === undefined) return;
        const outputs = selection?.getOutput(project) ?? [];
        if (outputs.length === 0) return;
        moveOutput(DB, project, outputs, $locales, target.x, target.y, false);
    }

    function cancelScheduledMove() {
        if (moveFrame !== undefined) cancelAnimationFrame(moveFrame);
        moveFrame = undefined;
        pendingMoveTarget = undefined;
    }

    /**
     * What the output being dragged can align to, resolved ONCE when the gesture
     * starts (#117). Not per frame: every mid-drag revise mints new nodes, so
     * the output would only be findable in the scene some of the time — and on a
     * paused stage, which is the only stage that can be edited, nothing else
     * moves and the dragged output's size doesn't change, so one read holds.
     */
    let dragAlignment: AlignmentTargets | undefined;
    /** A Shape is placed by its form's TOP-left anchor while its box is measured
     *  from the bottom-left, so its drag coordinates are offset by its height. */
    let dragOffset = 0;

    function startSnapping(selected: Evaluate) {
        const scene = $stageScene?.();
        dragAlignment = scene
            ? getAlignmentTargetsForCreator(scene, selected)
            : undefined;
        dragOffset = dragAlignment
            ? shapeYOffset(dragAlignment.output, dragAlignment.moved.height)
            : 0;
    }

    function stopSnapping() {
        dragAlignment = undefined;
        dragOffset = 0;
        selection?.setMoving(false);
    }

    /**
     * Where a dragged output should actually land: snapped to the grid (when the
     * creator has it on) and to what else is on stage, unless Alt is held. Also
     * publishes what it snapped to, and says it — but only when the constraint
     * changes, since a drag streams positions and a free drag should be silent.
     */
    function snapDrag(x: number, y: number, suspended: boolean) {
        const alignment = dragAlignment;
        if (
            suspended ||
            alignment === undefined ||
            renderedFocus === undefined
        ) {
            if ((selection?.guides.length ?? 0) > 0) selection?.setGuides([]);
            return { x, y };
        }
        // A constant number of screen pixels, so a snap feels the same at any zoom.
        const scale = rootScale(0, renderedFocus.z);
        const tolerance =
            SnapTolerancePixels /
            (PX_PER_METER *
                (scale === 0 || !Number.isFinite(scale) ? 1 : scale));
        const result = snapPlace(
            boxAt(alignment.moved, x, y - dragOffset),
            alignment.targets,
            {
                tolerance,
                grid,
                freeX: alignment.freeX,
                freeY: alignment.freeY,
            },
        );
        // Guides are computed in the moved output's parent frame and drawn in the
        // stage's, so shift them by where that parent sits.
        const guides = result.guides.map((guide) =>
            offsetGuide(guide, alignment.frame),
        );
        if (!sameGuides(guides, selection?.guides ?? [])) {
            selection?.setGuides(guides);
            if (guides.length > 0)
                $announce?.(
                    'stage-snap',
                    $locales.getLocale().language,
                    describeMove($locales, result.guides, {
                        x: result.x,
                        y: result.y,
                        z: 0,
                    }),
                );
        }
        return { x: result.x, y: result.y + dragOffset };
    }

    /* We get these functions from the stage view, if there is one. */
    let stage = $state<ReturnType<typeof StageView> | undefined>();

    // The place the output is focusing on. Bound to the stage's focus, unless set here.
    // svelte-ignore state_referenced_locally
    let renderedFocus = $state<Place>(createPlace(evaluator, 0, 0, -12));

    /** A map from key string IDs to whether they are up or down */
    const keysDown: Map<string, boolean> = new Map();

    /** Whether this stage told Button it is down, so exactly one release follows
     *  however the press ends: on the stage, off it, cancelled, or by losing focus. */
    let buttonDown = false;

    /** Event cache for touch panning and zooming */
    let pointersByIndex = $state<PointerEvent[]>([]);
    /** Whether the in-progress gesture is panning the camera, so it must not also feed
     *  the Pointer stream. */
    let panningCamera = $state(false);
    let startDifference = $state<number | undefined>();
    let startMidpoint = $state<{ x: number; y: number } | undefined>();
    let startGestureOffset = $state<
        { x: number; y: number; zoom: number } | undefined
    >();

    let keyboardInputView = $state<HTMLInputElement | undefined>();
    let chatInputView = $state<HTMLInputElement | undefined>();
    let chatText = $state('');

    const interactive = $derived(!mini);
    const exception = $derived(
        value instanceof ExceptionValue ? value : undefined,
    );
    const permissionException = $derived(
        exception instanceof PermissionException ? exception : undefined,
    );

    /** Browser permissions the project references but for which the user hasn't yet made a decision. */
    const pendingPermissions = $derived(
        new Set<PermissionName>(
            [...project.getRequiredPermissions()].filter(
                (p) => $consent[p] === 'unknown',
            ),
        ),
    );

    /** Permission reasons as gate warnings, in the same stable order as the splash. */
    const permissionWarnings = $derived(
        [...pendingPermissions].map<GateWarning>((permission) => ({
            kind: 'permission',
            permission,
        })),
    );

    /** Whether the project uses a micro:bit and this page hasn't asked for one yet. */
    const pendingMicroBit = $derived(
        project.usesMicroBit() && !$MicroBitAskedStore,
    );

    /** Load the connection library before Start is clicked, so the browser's
     *  picker opens while the click still counts as a user gesture. */
    $effect(() => {
        if (pendingMicroBit) untrack(() => prepareMicroBit());
    });

    const microBitWarnings = $derived<GateWarning[]>(
        pendingMicroBit
            ? [
                  {
                      kind: 'microbit',
                      supported: $MicroBitStatusStore !== 'unsupported',
                  },
              ]
            : [],
    );

    /** All reasons the gate shows: pending permissions, a board to connect, and content warnings. */
    const gateWarnings = $derived([
        ...permissionWarnings,
        ...microBitWarnings,
        ...warnings,
    ]);

    /** Show the pre-evaluation gate only before the evaluator has started —
     *  afterwards, permission denial flows through the exception branch, and
     *  content warnings have already been acknowledged. */
    const needsGate = $derived(
        !evaluator.isStarted() &&
            (gateWarnings.length > 0 || blocks.length > 0),
    );

    /** The program uses a board and none is connected (a guide example that
     *  played without the gate, a closed picker, or a board that dropped out), so
     *  the stage is covered with a card saying so until the student connects one
     *  or chooses to run without. The program keeps running behind it. */
    const missingMicroBit = $derived<GateWarning | undefined>(
        interactive &&
            !needsGate &&
            !$MicroBitDeclinedStore &&
            // Kept up while a chosen board connects, so the card can say so.
            ($MicroBitStatusStore === 'disconnected' ||
                $MicroBitLinkingStore) &&
            project.usesMicroBit()
            ? { kind: 'microbit-missing', dropped: $MicroBitDroppedStore }
            : undefined,
    );

    /** Choosing a board closes the browser's picker seconds before it connects, so say it is connecting. */
    $effect(() => {
        if (!$MicroBitLinkingStore) return;
        untrack(() => {
            if (announce && $announce)
                $announce(
                    'microbit',
                    $locales.getLanguages()[0],
                    $locales.getPrimaryPlainText(
                        (l) => l.ui.output.microbit.connecting,
                    ),
                );
        });
    });

    /** A board dropping out changes nothing a screen reader would otherwise hear, so say so once. */
    $effect(() => {
        // Only the drop itself is a dependency; an edit to the project must not say it again.
        if (!$MicroBitDroppedStore) return;
        untrack(() => {
            if (interactive && project.usesMicroBit() && announce && $announce)
                $announce(
                    'microbit',
                    $locales.getLanguages()[0],
                    $locales.getPrimaryPlainText(
                        (l) => l.ui.output.microbit.dropped.header,
                    ),
                );
        });
    });
    /** The camera models still downloading, with a label for the gate. Each
     *  status only loads when the project actually uses that stream, so this is
     *  implicitly scoped to the running project. */
    const loadingModels = $derived(
        [
            {
                loading: handLandmarkerStatus.loading,
                progress: handLandmarkerStatus.progress,
                label: (l: LocaleText) => l.ui.output.download.hand,
            },
            {
                loading: faceLandmarkerStatus.loading,
                progress: faceLandmarkerStatus.progress,
                label: (l: LocaleText) => l.ui.output.download.face,
            },
            {
                loading: objectDetectorStatus.loading,
                progress: objectDetectorStatus.progress,
                label: (l: LocaleText) => l.ui.output.download.objects,
            },
        ].filter((m) => m.loading),
    );

    /** Start downloading any camera model this project uses as soon as it's
     *  opened, so the multi-MB download overlaps the camera-permission prompt
     *  instead of only starting after the viewer grants it. The model download
     *  needs no camera permission; the camera itself starts later, on consent.
     *  Skipped for mini previews, which don't show the download gate. */
    $effect(() => {
        if (mini || typeof window === 'undefined') return;
        const input = project.shares.input;
        if (project.getReferences(input.Hand).length > 0) prefetchHand();
        if (project.getReferences(input.Face).length > 0) prefetchFace();
        if (project.getReferences(input.Objects).length > 0) prefetchObjects();
    });

    /** Start fetching the recordings this project's instruments need as soon as
     *  it opens. The player now waits for them rather than synthesizing a
     *  placeholder, so this is what keeps the wait short: the bytes arrive
     *  while the creator is reading, instead of after they press play. Fetching
     *  needs no AudioContext — decoding does, and happens once play makes one. */
    $effect(() => {
        if (mini || typeof window === 'undefined') return;
        for (const instrument of referencedInstruments(project))
            samples.request(instrument);
    });

    /** The chip's label: which instruments we're waiting on, or which fell back
     *  to synthesis because their recordings wouldn't load. Undefined when
     *  there's nothing to say — no music, or everything ready. Named with each
     *  instrument's own localized name rather than its internal key. */
    let musicLoadingLabel = $derived.by(() => {
        if (musics.length === 0 && poseMusicOutput.length === 0)
            return undefined;
        const binds = instrumentBinds(project);
        const naming = (ids: string[]) =>
            ids
                .map(toInstrumentKey)
                .map((key) => (key === undefined ? undefined : binds.get(key)))
                .filter((bind) => bind !== undefined)
                .map((bind) => $locales.getName(bind.names))
                .join(', ');
        const loading = instrumentSamplesStatus.loading;
        if (loading.length > 0)
            return $locales
                .concretize((l) => l.ui.output.sound.loading, {
                    instruments: naming(loading),
                })
                .toText();
        const failed = instrumentSamplesStatus.failed;
        if (failed.length > 0)
            return $locales
                .concretize((l) => l.ui.output.sound.synthesized, {
                    instruments: naming(failed),
                })
                .toText();
        return undefined;
    });

    /** Top up from what is actually on stage. An instrument built from computed
     *  text (`🔈(name)`) names nothing in the source, so the reference scan
     *  can't see it; the evaluated tracks can. Requesting is idempotent. */
    $effect(() => {
        if (mini || typeof window === 'undefined') return;
        for (const music of [
            ...musics,
            ...poseMusicOutput.map((music) => music.toData()),
        ])
            for (const instrument of musicInstruments(music))
                samples.request(instrument);
    });

    /** Localized "Loading X…" chip label for a model, used in mini mode where
     *  the download gate is suppressed and the corner chip is the only cue. */
    function modelLoadingLabel(model: (l: LocaleText) => string): string {
        return (
            $locales
                .concretize((l) => l.ui.output.download.loading, {
                    model: $locales.getUnannotatedPrimaryText(model),
                })
                ?.toText() ?? ''
        );
    }

    /** Announce a model download starting through the centralized Announcer
     *  (the status chips previously sat in a local aria-live region — see
     *  CLAUDE.md). Say text is deliberately NOT announced: it is already
     *  spoken aloud via speech synthesis; sensor meters change continuously
     *  and have focus-time labels instead. */
    const announcedModels = new Set<string>();
    $effect(() => {
        const models: [string, boolean, (l: LocaleText) => string][] = [
            [
                'hand',
                handLandmarkerStatus.loading,
                (l) => l.ui.output.download.hand,
            ],
            [
                'face',
                faceLandmarkerStatus.loading,
                (l) => l.ui.output.download.face,
            ],
            [
                'objects',
                objectDetectorStatus.loading,
                (l) => l.ui.output.download.objects,
            ],
        ];
        for (const [model, loading, label] of models) {
            if (!loading) {
                announcedModels.delete(model);
                continue;
            }
            if (announcedModels.has(model)) continue;
            announcedModels.add(model);
            if (announce && $announce)
                $announce(
                    'model-loading',
                    $locales.getLanguages()[0],
                    modelLoadingLabel(label),
                );
        }
    });

    /** After Start, keep the gate up as a download screen until every required
     *  camera model is ready, so the project isn't shown mid-download. A model
     *  only loads once evaluation has started, and the `needsGate` branch takes
     *  precedence in the render, so no explicit "started" check is needed. */
    const downloading = $derived(
        !mini && loadingModels.length > 0
            ? {
                  models: loadingModels.map((m) => m.label),
                  // Aggregate progress: average the known fractions, treating an
                  // as-yet-unknown total as 0 so the bar still advances.
                  progress: loadingModels.some((m) => m.progress === undefined)
                      ? undefined
                      : loadingModels.reduce(
                            (sum, m) => sum + (m.progress ?? 0),
                            0,
                        ) / loadingModels.length,
              }
            : undefined,
    );

    /** Whether the micro:bit setup dialog is open; it is loaded only once asked for. */
    let settingUpMicroBit = $state(false);
    const setUpBoard = {
        label: (l: LocaleText) => l.ui.output.microbit.setup.open.label,
        tip: (l: LocaleText) => l.ui.output.microbit.setup.open.tip,
        action: () => (settingUpMicroBit = true),
        testid: 'microbit-setup-open',
    };

    /** Ask the browser while the click is still a user gesture, since the
     *  stream's own request comes later and WebKit may refuse it unprompted. */
    function handleStart() {
        // The board's picker is asked for first, since it is the one that
        // must open inside the click; a program runs on defaults without one.
        const board = pendingMicroBit ? connectMicroBit() : undefined;
        const pending = [...pendingPermissions];
        if (pending.length === 0) {
            if (board) board.then(() => onacknowledge?.());
            else onacknowledge?.();
            return;
        }
        Promise.all(
            pending.map((permission) =>
                requestAccess(permission).then((granted) =>
                    granted
                        ? grantConsent(permission)
                        : denyConsent(permission),
                ),
            ),
        ).then(() => onacknowledge?.());
    }

    /** What the browser currently says about the permission a denial is
     *  about, so a block it will no longer prompt for can be explained. */
    let deniedPermissionState = $state<
        ConsentState | 'unsupported' | undefined
    >(undefined);

    /** While a denial shows, watch its permission, so allowing it in the
     *  browser's site settings starts the project without another click. */
    $effect(() => {
        const permission = permissionException?.permission;
        // Untracked, since hosts pass a new closure on every render.
        if (permission === undefined || untrack(() => onretry) === undefined)
            return;
        let live = true;
        deniedPermissionState = undefined;
        queryPermission(permission).then((state) => {
            if (live) deniedPermissionState = state;
        });
        const stop = watchPermission(permission, (state) => {
            deniedPermissionState = state;
            if (state === ConsentState.Granted) {
                grantConsent(permission);
                onretry?.();
            }
        });
        return () => {
            live = false;
            stop();
        };
    });

    /** Each family keeps the setting somewhere else; chosen outside the
     *  accessor so the locale path stays reflectable. */
    const BlockedSteps: Record<BrowserFamily, LocaleTextAccessor> = {
        chromium: (l) => l.ui.output.permission.blocked.chromium,
        safari: (l) => l.ui.output.permission.blocked.safari,
        firefox: (l) => l.ui.output.permission.blocked.firefox,
        other: (l) => l.ui.output.permission.blocked.other,
    };

    const blockedSteps = $derived(
        permissionException !== undefined &&
            deniedPermissionState === ConsentState.Denied
            ? BlockedSteps[
                  getBrowserFamily(
                      typeof navigator === 'undefined'
                          ? ''
                          : navigator.userAgent,
                  )
              ]
            : undefined,
    );

    function handleRetry() {
        const permission = permissionException?.permission;
        if (permission === undefined) {
            onretry?.();
            return;
        }
        requestAccess(permission).then((granted) => {
            if (granted) grantConsent(permission);
            onretry?.();
        });
    }

    /** Every time the value changes, try to parse a Stage from it. */
    const stageValue = $derived(
        value === undefined ? undefined : toStage(evaluator, value),
    );

    export function adjustZoom(steps: number) {
        stage?.zoomSteps(steps);
    }

    export function resetZoom() {
        stage?.resetFocus();
    }

    /** Every time the stage value changes, load any new fonts we might need */
    $effect(() => {
        if (stageValue) {
            const faces = stageValue.gatherFaces(new Set());
            untrack(() => {
                faces.forEach((face) => {
                    // Make sure this font is loaded. This is a little late -- we could do some static analysis
                    // and try to determine this in advance -- but anything can compute a font name. Maybe an optimization later.
                    if (face) Fonts.loadFace(face);
                });
            });
        }
    });

    /** Keep track of whether the creator is typing, so we can blur output until the next change. */
    const typing = $derived(
        blurOnTyping &&
            !mini &&
            $evaluation?.playing === true &&
            $keyboardEditIdle === IdleKind.Typing,
    );

    /** The stage background the adapt decision is made from: the first one this
     *  run produced. Latched to the run rather than recomputed per frame — a
     *  program that animates its background across the threshold would
     *  otherwise flip every color on the stage mid-performance, and contrast
     *  only holds if they all move together. Every revision builds a new
     *  Evaluator, so a creator dragging the background in the palette still
     *  sees the decision change immediately. */
    let decided = $state<{ evaluator: Evaluator; back: Color } | undefined>();
    $effect(() => {
        const run = evaluator;
        const settled = untrack(() => decided?.evaluator === run);
        // Only read the stage until this run has decided; afterwards the
        // effect's only dependency is `evaluator`, so it stops running per frame.
        const back = settled ? undefined : stageValue?.background;
        untrack(() => {
            if (!settled && back !== undefined)
                decided = { evaluator: run, back };
        });
    });

    /** Whether this stage's colors are being flipped for a dark canvas: the
     *  viewer is in dark mode and hasn't opted out, and the stage is bright
     *  enough to be worth it. All of the stage's colors follow this one flag. */
    const adapting = $derived(
        $adaptingOutput &&
            decided?.evaluator === evaluator &&
            backgroundInvitesAdaptation(decided.back.lightness.toNumber()),
    );

    /** Keep the bindable background color up to date. Publishes the *adapted*
     *  color, so the tile, the fullscreen body, and the pause glyph describe
     *  what is actually on screen rather than what was authored. */
    $effect(() => {
        background =
            value instanceof ExceptionValue
                ? 'var(--wordplay-error)'
                : (stageValue?.background?.adapted(adapting) ?? null);
    });

    /** The color scheme this surface is, so theme tokens inside output resolve
     *  against the canvas rather than the UI around it. A stage declares its own
     *  (see StageView), so this only has to answer for the no-stage case: a plain
     *  value has no creator colors to protect, so it follows the app. */
    const scheme = $derived(
        stageValue !== undefined
            ? null
            : background instanceof Color
              ? background.lightness.greaterThan(0.5)
                  ? 'light'
                  : 'dark'
              : null,
    );

    /** Keep the bindable hasStagePlace flag up to date. */
    $effect(() => {
        hasStagePlace = stageValue?.place !== undefined;
    });

    /** A monochrome glyph color that contrasts with the output background so the
     *  pause watermark stays legible: black on a light stage, white on a dark one.
     *  Non-stage values render on the (light-pinned) theme background, so their
     *  contrast is just the theme foreground. */
    const pauseColor = $derived(
        background instanceof Color
            ? background.lightness.greaterThan(0.5)
                ? 'black'
                : 'white'
            : 'var(--wordplay-foreground)',
    );

    /** Keep track of streams that listen for keyboard input */
    const keys = $derived(
        $evaluation !== undefined &&
            $evaluation.evaluator.getBasisStreamsOfType(Key).length > 0,
    );
    const placements = $derived(
        $evaluation !== undefined &&
            $evaluation.evaluator.getBasisStreamsOfType(Placement).length > 0,
    );
    const chats = $derived(
        $evaluation !== undefined &&
            $evaluation.evaluator.getBasisStreamsOfType(Chat).length > 0,
    );

    /**
     * Whether this project's code asks for keyboard input at all, read from the
     * source rather than from streams the evaluator has created. The stage needs a
     * focus target from the moment it's on screen: a program whose `Key()` hasn't
     * evaluated yet has no stream, and without the sink below a keystroke lands in
     * the editor and edits the source instead (#1285). Only the sink uses this —
     * the on-screen keyboard and key pad still follow the live streams, so what a
     * touch device offers stays tied to what's actually listening.
     */
    const listensForKeys = $derived(
        evaluator.project.getReferences(evaluator.project.shares.input.Key)
            .length > 0 ||
            evaluator.project.getReferences(
                evaluator.project.shares.input.Placement,
            ).length > 0,
    );

    /**
     * Which keys this project listens for, when we're on a touch screen and
     * could offer them as buttons instead of the on-screen keyboard. Analysis
     * is cached per project revision, so this costs nothing to re-derive.
     */
    const keyAnalysis = $derived(
        TouchSupported && interactive && (keys || placements)
            ? analyzeProjectKeys(evaluator.project)
            : undefined,
    );
    /** The pad to show, if any. A project we couldn't fully bound still gets one
     *  for the keys it provably compares against — those are the keys it's
     *  played with — and keeps the keyboard for the rest. */
    const keyPad = $derived(
        keyAnalysis === undefined
            ? undefined
            : keyAnalysis.kind !== 'unbounded'
              ? keyAnalysis
              : keyAnalysis.keys.size > 0
                ? ({
                      kind: 'specific',
                      keys: keyAnalysis.keys,
                      actions: keyAnalysis.actions,
                  } as const)
                : undefined,
    );

    /** Only a project whose keys we bounded completely can have the on-screen
     *  keyboard taken away; anything else would strand the keys we can't see. */
    const keyboardSuppressed = $derived(
        keyAnalysis !== undefined && keyAnalysis.kind !== 'unbounded',
    );

    /** Interactive stage inputs (like the chat field) are only live in play mode;
     *  both edit and debug map to playing === false. */
    const playing = $derived($evaluation?.playing === true);
    /** Stepping through a paused program: each step's output is news, so it's
     *  announced even though the program isn't running. */
    const stepping = $derived($evaluation?.mode === 'debug');

    /** What this stage's physics says about letter shapes: it's waiting for
     *  them, or some text that asked for them collides by its box. Reported by
     *  the stage's own physics, so it never describes another stage. */
    let outlineStatus = $state<OutlineStatus>(undefined);
    const outlineLabel = $derived(
        outlineStatus === undefined
            ? undefined
            : $locales.getPrimaryPlainText((l) =>
                  outlineStatus === 'waiting'
                      ? l.ui.output.outline.loading
                      : l.ui.output.outline.boxes,
              ),
    );

    /** Say so once on entering each state, since the chip only speaks to a
     *  pointer, and a stage that silently doesn't move reads as broken. */
    let announcedOutline: OutlineStatus = undefined;
    $effect(() => {
        if (outlineStatus === announcedOutline) return;
        announcedOutline = outlineStatus;
        if (outlineLabel !== undefined && announce && $announce)
            $announce(
                'model-loading',
                $locales.getLanguages()[0],
                outlineLabel,
            );
    });

    /** Keep track of active sensor streams */
    const hasMicrophoneStream = $derived(
        $evaluation !== undefined &&
            ($evaluation.evaluator.getBasisStreamsOfType(Volume).length > 0 ||
                $evaluation.evaluator.getBasisStreamsOfType(Pitch).length > 0 ||
                $evaluation.evaluator.getBasisStreamsOfType(SpeechStream)
                    .length > 0),
    );

    const hasCameraStream = $derived(
        $evaluation !== undefined &&
            ($evaluation.evaluator.getBasisStreamsOfType(Camera).length > 0 ||
                $evaluation.evaluator.getBasisStreamsOfType(Hand).length > 0 ||
                $evaluation.evaluator.getBasisStreamsOfType(Face).length > 0 ||
                $evaluation.evaluator.getBasisStreamsOfType(Objects).length >
                    0),
    );

    /** The last summary spoken, and the value and property it came from, so
     *  the next announcement can describe what CHANGED rather than repeating
     *  a summary a screen reader would ignore (see describeChange.ts). */
    let lastSummary: string | undefined = undefined;
    let lastAnnouncedValue: Value | undefined = undefined;
    let lastAnnouncedProperty: string | undefined = undefined;
    /** When the output was last examined, to bound the work to once per
     *  interval whether or not anything was said. */
    let lastValueCheck: number | undefined = undefined;
    /** How often a running program is re-examined for something new to say.
     *  Matches StageView's StillDuration: about as fast as a description can
     *  be read. */
    const RefreshInterval = 1000;

    /** Describe the current output for a screen reader, or undefined when
     *  there's nothing to say. */
    function describeValue(): string | undefined {
        {
            if (value === undefined) return undefined;
            // The generic `Value.getDescription` for any structure value
            // just returns the term "structure" — useless for a screen
            // reader. Prefer:
            //   - the rich, localized description for known output types
            //     (Phrase/Group/Stage/Shape/Say),
            //   - the BCT color name for Color values,
            //   - the literal text for TextValue (saying the type name
            //     "text" is uninformative; speak what the program produced).
            const output = toOutput(evaluator, value, new NameGenerator());
            // A Say is spoken aloud by speech synthesis below; announcing its
            // text here too would deliver it twice, in two different voices.
            // Checked before the stage below, since a bare Say becomes a stage.
            if (output instanceof Say) return;
            // Anything that renders as a stage is described by StageView, which
            // says what entered, changed, and moved — richer than a summary,
            // and a diff of the value can't recover movement or animation.
            // Describing it here too would deliver it twice, for the same
            // reason as the Say above.
            if (stageValue !== undefined) return;
            const colorValue = output ? undefined : toColor(value);
            const body = exception
                ? `${exception.getExceptionDescription($locales).toText()}: ${exception.getExplanation($locales).toText()}`
                : output !== undefined
                  ? output.getDescription($locales, true)
                  : colorValue !== undefined
                    ? describeColorLocalized(
                          $locales,
                          colorValue.lightness.toNumber(),
                          colorValue.chroma.toNumber(),
                          colorValue.hue.toNumber(),
                      )
                    : // Scalars ARE their value: a number, boolean, or text
                      // says nothing useful as "number"/"boolean"/"text", so
                      // speak what the program produced (with its unit). A
                      // structure is named by its type, since its generic
                      // description is just the word "structure". Collections
                      // deliberately fall through to that generic description:
                      // reading a whole list aloud on every change would bury
                      // the creator, and their changes are announced by
                      // describeValueChange instead.
                      value instanceof TextValue ||
                        value instanceof NumberValue ||
                        value instanceof BoolValue ||
                        value instanceof NoneValue ||
                        value instanceof StructureValue
                      ? renderValueForSpeech($locales, value)
                      : concretize(
                            $locales,
                            $locales.getPrimaryPlainText(
                                value.getDescription(),
                            ),
                            {},
                        ).toText();
            // Prefix with the localized "output" term so the screen reader
            // user can tell stage-output announcements apart from editor
            // and chooser announcements.
            return `${$locales.getPrimaryPlainText((l) =>
                getConceptName(l, 'output'),
            )} ${body}`;
        }
    }

    /** Say what's new about the output.
     *
     *  When the summary itself changed — a new type, or a scalar whose value
     *  is its summary — say the summary. When it didn't, say the next thing
     *  inside the value that did ("eyesOpen true"), because a screen reader
     *  will not re-read a live region whose text is unchanged, so repeating
     *  "Face" is heard exactly once. When nothing changed, say nothing.
     *
     *  Throttled to once per interval whether or not anything is announced: a
     *  stream like `Time()` produces a new value every frame, and sixty
     *  descriptions a second is noise no one can follow. */
    function announceValue(force = false) {
        if (!$announce) return;
        const now = Date.now();
        // The interval is already rate-limited by its own period, so it forces
        // through. Throttling it too meant a tick landing a millisecond early
        // (timer drift is routine) was dropped.
        if (
            !force &&
            lastValueCheck !== undefined &&
            now - lastValueCheck < RefreshInterval
        )
            return;
        lastValueCheck = now;

        const summary = describeValue();
        if (summary === undefined) return;

        // A new summary is the news; the diff starts over from it.
        if (summary !== lastSummary) {
            lastSummary = summary;
            lastAnnouncedValue = value;
            lastAnnouncedProperty = undefined;
            $announce('value', $locales.getLanguages()[0], summary);
            return;
        }

        // Same summary: find the next difference inside, resuming after the
        // property announced last time so one constantly-moving property
        // (an Expression's `place`) can't hide all the others.
        if (lastAnnouncedValue === undefined || value === undefined) return;
        const change = describeValueChange(
            $locales,
            lastAnnouncedValue,
            value,
            lastAnnouncedProperty,
        );
        if (change === undefined) return;
        // The baseline advances only when something is actually said, so a
        // value drifting by less than a tenth accumulates until it crosses
        // one instead of being re-zeroed every second and never heard.
        lastAnnouncedValue = value;
        lastAnnouncedProperty = change.name;
        $announce('value', $locales.getLanguages()[0], change.description);
    }

    // Announce when the value changes, but only while the program is producing
    // output. In edit mode the stage is a static preview of code the creator is
    // reading with the caret announcements — describing it there talks over the
    // editor, and over the tutorial's dialogue (which mounts a paused project).
    $effect(() => {
        value;
        if (!(playing || stepping)) return;
        untrack(() => announceValue());
    });

    // Sample on an interval while playing. This can't be left to the effect
    // above: the value prop doesn't change identity on every evaluation, so a
    // program whose output is visibly changing would announce once and then go
    // silent forever. Silence now means nothing changed, not that nothing is
    // running.
    //
    // The interval is created ONCE and checks `playing` untracked. Reading
    // `playing` reactively here would rebuild the timer on every evaluation —
    // clearing it before it ever reached a second, which is exactly why the
    // repetition never happened.
    $effect(() => {
        const interval = setInterval(
            () => untrack(() => (playing ? announceValue(true) : undefined)),
            RefreshInterval,
        );
        return () => clearInterval(interval);
    });

    /** When creator's preferred animation factor changes, update evaluator */
    $effect(() => evaluator.updateTimeMultiplier($animationFactor));

    /** Keys the stage maps onto Placement's axes of change. */
    function isPlacementKey(key: string) {
        return key.startsWith('Arrow') || key === '-' || key === '=';
    }

    /**
     * Give a key press or release to the streams that want it. Both the
     * physical keyboard and the on-screen key pad route through here, so a
     * tapped key is indistinguishable from a typed one — including for the
     * input recording that replay depends on.
     */
    function pressKey(key: string, down: boolean) {
        keysDown.set(key, down);

        if (!evaluator.isPlaying()) return;

        evaluator.singletonReact(Key, (stream) => stream.react({ key, down }));

        // Only a press is announced and steers Placement, matching what a
        // physical keyboard does.
        if (!down) return;

        if ($announce) $announce('keyinput', $locales.getLanguages()[0], key);

        if (isPlacementKey(key))
            evaluator.singletonReact(Placement, (stream) =>
                stream.react({
                    x: keysDown.get('ArrowLeft')
                        ? -1
                        : keysDown.get('ArrowRight')
                          ? 1
                          : 0,
                    y: keysDown.get('ArrowUp')
                        ? 1
                        : keysDown.get('ArrowDown')
                          ? -1
                          : 0,
                    z: keysDown.get('-') ? 1 : keysDown.get('=') ? -1 : 0,
                }),
            );
    }

    /**
     * A window that loses focus mid-hold never delivers the key up, which
     * leaves the key latched and steers Placement the wrong way on the next
     * press. Route through pressKey rather than clearing the map, so a program
     * watching `Key(down: ⊥)` still sees the release; snapshot first, since
     * pressKey mutates keysDown.
     */
    function releaseHeldKeys() {
        for (const [key, down] of Array.from(keysDown))
            if (down) pressKey(key, false);
    }

    function handleKeyUp(event: KeyboardEvent) {
        // Tab is for keyboard navigation, but still stops being held.
        if (event.key === 'Tab') {
            keysDown.set(event.key, false);
            return;
        }

        // The keyboard input is just a focus sink for key events; discard anything typed into it.
        if (keyboardInputView) {
            keyboardInputView.value = '';
        }

        pressKey(event.key, false);
    }

    function handleKeyDown(event: KeyboardEvent) {
        keysDown.set(event.key, true);

        const command = event.metaKey || event.ctrlKey;
        const shift = event.shiftKey;
        const select =
            (event.key === 'Enter' || event.key === ' ') && !command && !shift;

        // Never handle tab; that's for keyboard navigation.
        if (event.key === 'Tab') return;

        // While drawing, the keyboard builds a path rather than moving the camera, so a path
        // can be made with no pointer at all. The camera is still reachable — turn drawing off.
        if (drawing?.armed && editable) {
            const step = SnapIncrement;
            const move: Record<string, [number, number]> = {
                ArrowLeft: [-step, 0],
                ArrowRight: [step, 0],
                ArrowUp: [0, step],
                ArrowDown: [0, -step],
            };
            const delta = move[event.key];
            if (delta !== undefined) {
                event.preventDefault();
                event.stopPropagation();
                drawing.moveCursor(delta[0], delta[1]);
                announceCursor();
                return;
            }
            if (select) {
                event.preventDefault();
                event.stopPropagation();
                drawing.add({ ...drawing.cursor });
                announcePoints();
                return;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                // Two points or more is a path worth keeping; anything less was a false
                // start, and commitStroke drops it rather than leaving a dot in the program.
                commitStroke();
                return;
            }
        }

        // Adjust verse focus
        if (stage && !evaluator.isPlaying()) {
            const increment = 1;
            if (event.key === 'ArrowLeft') {
                event.stopPropagation();
                return stage.adjustFocus(1 * increment, 0);
            } else if (event.key === 'ArrowRight') {
                event.stopPropagation();
                return stage.adjustFocus(-1 * increment, 0);
            } else if (event.key === 'ArrowUp') {
                event.stopPropagation();
                return stage.adjustFocus(0, 1 * increment);
            } else if (event.key === 'ArrowDown') {
                event.stopPropagation();
                return stage.adjustFocus(0, -1 * increment);
            } else if (event.key === '+') {
                event.stopPropagation();
                return stage.zoomSteps(1);
            } else if (event.key === '_') {
                event.stopPropagation();
                return stage.zoomSteps(-1);
            }
        }

        // Find the nearest focusable
        if (
            event.altKey &&
            event.key.startsWith('Arrow') &&
            valueView &&
            document.activeElement?.classList.contains('output')
        ) {
            // Which way are we moving?
            const directions: Record<string, [x: number, y: number]> = {
                ArrowRight: [1, 0],
                ArrowLeft: [-1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1],
            };
            const direction = directions[event.key];

            if (direction) {
                const [dx, dy] = direction;
                const focusRect =
                    document.activeElement.getBoundingClientRect();

                const focusCenter = DOMRectCenter(focusRect);

                const focusable = getMeasuredFocusableOutput(focusCenter)
                    // Exclude
                    .filter(
                        (focusable) =>
                            (focusable.view !== document.activeElement &&
                                dx > 0 &&
                                focusRect.left < focusable.rect.left) ||
                            (dx < 0 &&
                                focusRect.right > focusable.rect.right) ||
                            (dy > 0 && focusRect.top < focusable.rect.top) ||
                            (dy < 0 &&
                                focusRect.bottom > focusable.rect.bottom),
                    )
                    // Sort by distance to center
                    .sort((a, b) => a.distance - b.distance);

                const nearest = focusable[0];
                if (nearest && nearest.view instanceof HTMLElement) {
                    setKeyboardFocus(
                        nearest.view,
                        'Focusing nearest view in output.',
                    );
                    event.stopPropagation();
                    return;
                }
            }
        }

        // Keyboard multi-select of outputs (paused + selectable), a decoupled "toggle" model: moving
        // focus (Tab / Alt+Arrow) never changes the selection; Space toggles the focused output in or
        // out; Enter selects ONLY the focused output and opens the palette; Escape clears; Cmd/Ctrl+A
        // selects all. Never mutate the selection mid handle-drag (mirrors selectPointerOutput).
        // Space and Cmd/Ctrl+A additionally need the palette open, since they only make a selection;
        // Enter is the keyboard way in, so like double-click it works without it.
        if (
            !evaluator.isPlaying() &&
            selectable &&
            selection &&
            !selection.dragging
        ) {
            const lang = $locales.getLanguages()[0];

            // Escape clears the whole selection (works even when focus is on the stage container).
            if (event.key === 'Escape' && !command && !shift) {
                if (!selection.isEmpty()) {
                    selection.empty();
                    if ($announce)
                        $announce(
                            'selection',
                            lang,
                            $locales.getPrimaryPlainText(
                                (l) => l.ui.output.cleared,
                            ),
                        );
                    event.stopPropagation();
                    return;
                }
            }

            // Delete/Backspace removes everything selected. Editable only, since
            // it changes the program, and gated on a non-empty selection so it
            // can't fire on a stray keystroke with nothing chosen. A phrase
            // being text-edited consumes these keys before they reach here.
            if (
                (event.key === 'Backspace' || event.key === 'Delete') &&
                !command &&
                !shift &&
                editable &&
                !selection.isEmpty()
            ) {
                const chosen = selection.getOutput(project);
                const result = removeOutput(project, chosen);
                event.preventDefault();
                event.stopPropagation();
                if (result === undefined) {
                    ignore();
                    if ($announce)
                        $announce(
                            'ignored',
                            lang,
                            $locales.getPrimaryPlainText(
                                (l) => l.ui.output.notRemovable,
                            ),
                        );
                    return;
                }
                selection.empty();
                Projects.reviseProject(result.project);
                if ($announce)
                    $announce(
                        'selection',
                        lang,
                        $locales
                            .concretize((l) => l.ui.output.removed, {
                                count: result.removed.length,
                            })
                            .toText(),
                    );
                return;
            }

            // Cmd/Ctrl+A selects every selectable output on stage.
            if (event.key === 'a' && command && !shift && inspecting) {
                const all = getFocusableOutput()
                    .map((el) =>
                        getOutputNodeFromID(getOutputNodeIDFromElement(el)),
                    )
                    .filter((e): e is Evaluate => e !== undefined);
                if (all.length > 0) {
                    selection.selectAll(project, all);
                    if ($announce)
                        $announce(
                            'selection',
                            lang,
                            $locales
                                .concretize((l) => l.ui.output.allSelected, {
                                    count: all.length,
                                })
                                .toText(),
                        );
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
            }

            const evaluate = getOutputNodeFromID(getOutputNodeIDFromFocus());
            if (evaluate !== undefined) {
                // Use the output's description (its aria-label) for recognizability — data-name is an
                // internal id. Read before any toggle so a group's "selected" name suffix isn't echoed.
                const name =
                    document.activeElement instanceof HTMLElement
                        ? (document.activeElement.getAttribute('aria-label') ??
                          '')
                        : '';

                // Space toggles the focused output's membership in the selection.
                if (event.key === ' ' && !command && !shift && inspecting) {
                    selection.toggle(project, evaluate);
                    const nowSelected = selection.includes(evaluate, project);
                    const count = selection.getOutput(project).length;
                    if ($announce)
                        $announce(
                            'selection',
                            lang,
                            nowSelected
                                ? $locales
                                      .concretize((l) => l.ui.output.selected, {
                                          name,
                                          count,
                                      })
                                      .toText()
                                : $locales
                                      .concretize(
                                          (l) => l.ui.output.deselected,
                                          { name, count },
                                      )
                                      .toText(),
                        );
                    // Suppress page scroll AND the role=button activation the leaf would otherwise fire.
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }

                // Enter selects only the focused output and opens the palette. (A sole-selected phrase
                // consumes Enter for text editing in PhraseView before it reaches here.)
                if (event.key === 'Enter' && !command && !shift) {
                    selection.setPaths(project, [evaluate], 'output');
                    selection.setPhrase(null);
                    revealPalette?.();
                    if ($announce)
                        $announce(
                            'selection',
                            lang,
                            $locales
                                .concretize((l) => l.ui.output.selectedOnly, {
                                    name,
                                })
                                .toText(),
                        );
                    event.stopPropagation();
                    return;
                }

                // Cmd/Ctrl+Backspace deletes the focused output.
                if (event.key === 'Backspace' && command) {
                    Projects.revise(project, [[evaluate, undefined]]);
                    event.stopPropagation();
                    return;
                }
            }
        }

        if (evaluator.isPlaying()) {
            // Was the target clicked on output with a name? Add it to choice streams.
            if (select && event.target instanceof HTMLElement) {
                recordSelection(event);
                event.stopPropagation();
            }
        }

        // If dragging the focus, stop
        if (drag) drag = undefined;
        movingOutput = false;
        stopSnapping();

        // Finally, if the event was ignored by all of the above, pass it to streams.
        pressKey(event.key, true);

        // Placement steers with these, so don't let them scroll the page too.
        if (evaluator.isPlaying() && isPlacementKey(event.key))
            event.stopPropagation();

        /**
         * A playing stage has just fed this key to its streams, so the page must
         * not also act on it. `stopPropagation` above is enough to stop *our*
         * page-scroll handler, but not the browser's own: Space on a focused
         * `tabindex="0"` div still scrolls the nearest scrolling ancestor, which
         * on a page that scrolls means pressing Space at a @Key example paged
         * the document out from under it. Only the keys that would scroll, and
         * only while playing — a paused stage isn't consuming anything, and
         * Tab must always stay with the browser.
         */
        if (evaluator.isPlaying() && ScrollingKeys.has(event.key))
            event.preventDefault();
    }

    /** The keys a browser scrolls a document with, which a playing stage consumes
     *  instead. Space and the arrows are the ones a program actually reads; the
     *  paging keys are here because they scroll too and a stage that swallows
     *  Space but not Page Down is stranger than one that swallows both. */
    const ScrollingKeys = new Set([
        ' ',
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'PageUp',
        'PageDown',
        'Home',
        'End',
    ]);

    function submitChat() {
        // Chat is a live input, so only accept messages while playing (not in edit/step).
        if (!evaluator.isPlaying()) return;

        // Get the message
        const message = chatText;

        // Reset the message
        chatText = '';

        // Pass the message to the chats
        evaluator.singletonReact(Chat, (stream) => stream.react(message));
    }

    function submitChatForm(event: SubmitEvent) {
        event.preventDefault();
        submitChat();
    }

    function handleWheel(event: WheelEvent) {
        if (stage && (wheel || event.shiftKey)) {
            // deltaMode matters: a mouse that reports lines rather than pixels sends ~3
            // per notch, which read as pixels was no zoom at all.
            stage.zoomWheel(event.deltaY, event.deltaMode);
            event.preventDefault();
        }
    }

    /** The kind of the last pointer press, so the touch-only mousedown fix below
     *  can tell a synthetic post-touch mousedown from a real mouse press. */
    let lastPointerType = $state<string>('mouse');

    /** Whether a press landed on selectable text rather than on the stage or its
     *  chrome. Text is selectable on a read-only stage that isn't playing (it
     *  never drags or pans, so there is no gesture to compete with; while it
     *  plays, a press is input to the program) and in non-stage value output.
     *  Used to hold back the preventDefault calls that would otherwise stop the
     *  browser from starting a selection. */
    function pressedOnSelectableText(event: Event): boolean {
        const target = event.target;
        if (!(target instanceof Element)) return false;
        // Non-stage output: everything the value view renders is selectable.
        if (stageValue === undefined)
            return target.closest('.message') !== null;
        return (
            !editable &&
            !evaluator.isPlaying() &&
            target.closest('.output.phrase') !== null
        );
    }

    /**
     * When the pointer is pressed down:
     * 1) Focus on the keyboard input if there is any
     * 2) Record a button down event if there is a button stream
     * 3) Reset the selection if not playing
     * 4) Send a placement navigation event based on the position of the pointer if there is a placement stream
     * 5) Initiate an output drag
     * */
    function handlePointerDown(event: PointerEvent) {
        // Add event to pointer event cache for
        pointersByIndex.push(event);
        lastPointerType = event.pointerType;

        // A second pointer turns this into a pinch gesture, so abandon any in-progress pan.
        if (pointersByIndex.length >= 2) {
            drag = undefined;
            movingOutput = false;
            stopSnapping();
        }

        // Focus the keyboard sink if it exists, otherwise the chat field.
        const inputView = keyboardInputView ?? chatInputView;
        if (inputView) {
            setKeyboardFocus(
                inputView,
                'Focusing output text field on pointer down.',
            );
            event.stopPropagation();
            // Keep the focus and the propagation stop, but let the browser begin
            // a text selection when the press landed on selectable text —
            // preventDefault here is what stopped drag-to-select.
            if (!pressedOnSelectableText(event)) event.preventDefault();
        } else if (valueView) {
            setKeyboardFocus(valueView, 'Focusing on stage');
        }

        // If the evaluator is playing, record button events.
        if (evaluator.isPlaying()) {
            // Report where the tap landed before the button fires, so a touch
            // tap (which may send no pointer move) still carries its position.
            reactPointerStream(event);
            evaluator.singletonReact(Button, (stream) => stream.react(true));
            buttonDown = true;

            // Was the target clicked on output with a name? Add it to choice streams.
            // Element, not HTMLElement: a custom character in a phrase is inline SVG.
            if (event.target instanceof Element) {
                const output = event.target.closest('.output');
                if (output instanceof HTMLElement) recordSelection(event);
            }
        }
        // If we're selectable and not playing, select output.
        else if (inspecting) {
            // While drawing, a press starts a stroke rather than selecting: the creator is
            // adding output, not picking it.
            if (drawing?.armed && editable) {
                if (selection) selection.setPaths(project, [], 'output');
            } else if (!selectPointerOutput(event)) {
                ignore();
            }
        }

        // If there's a Placement, send it some navigation events based on position.
        // Only while playing — Placement is a live input, so clicking output to select it
        // in edit/debug mode must not also nudge its placement.
        if (evaluator.isPlaying() && valueView && stageValue) {
            evaluator.singletonReact(Placement, (placement) => {
                // First, find the output on stage that this placement is placing,
                // so we can find the position of the pointer relative to the output.
                const latest = placement.latest();
                const output =
                    stageValue.find(
                        (output) => output.place?.value === latest,
                    ) ??
                    (stageValue.place?.value === latest
                        ? stageValue
                        : undefined);
                // Couldn't find the output? Move to the next one.
                if (output === undefined) return;

                // Now find the view of the output.
                const outputView =
                    output === stageValue
                        ? valueView
                        : valueView?.querySelector(
                              `[data-id="${output.getHTMLID()}"]`,
                          );
                // Couldn't find the view? Move on to the next one.
                if (!outputView) return;

                const outputRect = outputView.getBoundingClientRect();
                const outputX = outputRect.left + outputRect.width / 2;
                const outputY = outputRect.top + outputRect.height / 2;
                const relativePointerX = event.clientX - outputX;
                const relativePointerY = event.clientY - outputY;
                const atan2 =
                    (Math.atan2(relativePointerY, relativePointerX) * 180) /
                    Math.PI;
                const angle =
                    relativePointerY < 0 ? Math.abs(atan2) : 360 - atan2;

                const threshold = 20;

                const xDirection =
                    angle < 90 - threshold || angle > 270 + threshold
                        ? 1
                        : angle > 90 + threshold && angle < 270 - threshold
                          ? -1
                          : 0;

                const yDirection =
                    angle > threshold && angle < 180 - threshold
                        ? 1
                        : angle > 180 + threshold && angle < 360 - threshold
                          ? -1
                          : 0;

                // Divide the 360 degrees into 45 degree segments
                // Send the navigation directions to all all of the placements.
                placement.react({
                    x: xDirection,
                    y: yDirection,
                    z: 0,
                });
            });
        }

        // If there's a focus, start dragging — but only when editable. Dragging to pan the
        // view (or move a selected output) is an editing affordance; read-only stages like
        // how-to previews shouldn't pan on drag.
        if (editable && valueView && renderedFocus) {
            const output = selection?.getOutput(project) ?? [];

            // Whether this drag will MOVE a selected output (a non-Stage output, while paused
            // and editable) versus PAN the focus. Mirrors the decision in handlePointerMove —
            // it must agree so the drag's start place matches the gesture. A selected Stage (or
            // empty/playing) pans, so its start place is the rendered focus, NOT the Stage's
            // own place; panning then only moves x/y and retains the focus's z.
            const selectedOutput = output[0];
            const movable =
                !evaluator.isPlaying() &&
                selectedOutput !== undefined &&
                !selectedOutput.is(
                    project.shares.output.Stage,
                    project.getNodeContext(selectedOutput),
                );

            // Start dragging.
            const rect = valueView.getBoundingClientRect();
            const dx = event.clientX - rect.left;
            const dy = event.clientY - rect.top;
            const { x: mx, y: my } = screenToStage(
                dx - rect.width / 2,
                dy - rect.height / 2,
                renderedFocus.x,
                renderedFocus.y,
                renderedFocus.z,
            );
            const place =
                // If drawing, the start place is where the press was
                drawing?.armed && editable
                    ? new Place(renderedFocus.value, mx, my, 0)
                    : // If moving a selected output, start from its place.
                      movable
                      ? getOrCreatePlace(
                            project,
                            $locales,
                            selectedOutput,
                            evaluator.project.getNodeContext(selectedOutput),
                        )
                      : // Otherwise we're panning: start from the rendered focus.
                        renderedFocus;

            // While playing, a plain drag belongs to the program: it is how Pointer and
            // Placement receive input, and panning with it moves the stage under content
            // that is chasing the pointer. Shift opts into panning, mirroring shift+wheel
            // to zoom; two fingers pan on touch. Paused, a drag pans as it always has.
            const panning = !(drawing?.armed && editable) && !movable;
            // A gesture that drives the camera is the camera's alone: letting it also feed
            // Pointer moves the stage under content that is chasing the pointer, which is
            // what made panning run away in the first place. Only a gesture that actually
            // pans counts — a plain drag while playing is the program's, and must still
            // reach Pointer.
            panningCamera = panning && mayPan(event) && evaluator.isPlaying();
            if (place && !(panning && !mayPan(event))) {
                drag = {
                    startPlace: place,
                    // Panning adjusts the audience's offset, so anchor it here. A press
                    // that never becomes a drag leaves it untouched, which is why fitting
                    // is no longer switched off on every click.
                    startOffset: stage?.getOffset(),
                    left: dx,
                    top: dy,
                };
                // A fresh press is a click until it travels far enough to be a drag.
                movingOutput = false;
                // Mark an on-stage gesture in progress when this drag will MOVE an output (not a pan
                // or paint), so ProjectView can defer conflict/concept-index work until release.
                if (movable) {
                    selection?.setInteracting(true);
                    startSnapping(selectedOutput);
                }
                // Note where the press landed. Whether it becomes a swept stroke or one
                // clicked-out point isn't known until the pointer moves, and nothing reaches
                // the project either way until the stroke ends.
                if (drawing?.armed && editable) drawing.press({ x: mx, y: my });
            }
        }
    }

    /**
     * When the pointer moves:
     * 1) If we're pinching, zoom in and out based on the change in distance between the two pointers.
     * 2) If we're panning, pan
     * 3) If there's a Pointer stream, send a new point
     */
    function handlePointerMove(event: PointerEvent) {
        // TOUCH PANNING AND ZOOMING

        // Find the last event we had for this pointer.
        const index = pointersByIndex.findIndex(
            (ev) => ev.pointerId === event.pointerId,
        );
        // Replace it with this new event
        if (index >= 0) pointersByIndex[index] = event;

        // If there are two pointers down, this is a pinch: zoom by their distance and pan
        // by their midpoint. Panning here rather than on a single-finger drag is what makes
        // the stage pannable on a touch screen at all — a one-finger drag is how Pointer
        // streams receive input, so panning with it would fight the program, and it is
        // gated on `editable` so an audience never gets it. This block runs before that
        // gate, so a two-finger gesture works for an audience too.
        const [firstPointer, secondPointer] = pointersByIndex;
        if (
            pointersByIndex.length === 2 &&
            firstPointer !== undefined &&
            secondPointer !== undefined
        ) {
            // Find the Euclidean distance between the two pointers
            const currentPointerDifference = Math.hypot(
                firstPointer.clientX - secondPointer.clientX,
                firstPointer.clientY - secondPointer.clientY,
            );
            const currentMidpoint = {
                x: (firstPointer.clientX + secondPointer.clientX) / 2,
                y: (firstPointer.clientY + secondPointer.clientY) / 2,
            };
            // No anchor yet? Anchor the gesture on the current distance, midpoint, and the
            // audience's offset, so the whole gesture is measured from where it started.
            if (
                startDifference === undefined ||
                startMidpoint === undefined ||
                startGestureOffset === undefined
            ) {
                startDifference = currentPointerDifference;
                startMidpoint = currentMidpoint;
                startGestureOffset = stage?.getOffset() ?? {
                    x: 0,
                    y: 0,
                    zoom: 1,
                };
            } else if (stage) {
                // Spreading the fingers twice as far apart zooms twice as far in. This is
                // the same law the wheel and the buttons now follow, stated in the units
                // the gesture already has.
                const zoom =
                    startGestureOffset.zoom *
                    (currentPointerDifference / startDifference);
                const scale = rootScale(0, renderedFocus.z);
                // Screen pixels to metres at the current scale, and in the same sign
                // convention the mouse drag-pan uses: a larger focus x/y translates content
                // right/down, so content follows the fingers.
                const dx =
                    (currentMidpoint.x - startMidpoint.x) /
                    (PX_PER_METER * scale);
                const dy =
                    (currentMidpoint.y - startMidpoint.y) /
                    (PX_PER_METER * scale);
                if (!isNaN(zoom) && !isNaN(dx) && !isNaN(dy))
                    stage.setOffset(
                        startGestureOffset.x + dx,
                        startGestureOffset.y + dy,
                        zoom,
                    );
            }
        }

        // POINTER PANNING AND ZOOMING

        // Handle focus or output moves.. but NOT while a rotation/size handle drag is in
        // progress — the handle owns that gesture, and moving/panning here would revise the
        // project concurrently, breaking the selection path (and crashing on an empty one).
        if (
            pointersByIndex.length < 2 &&
            event.buttons === 1 &&
            drag &&
            renderedFocus &&
            !selection?.rotationDragging &&
            !selection?.sizeDragging
        ) {
            const valueRect = valueView?.getBoundingClientRect();
            if (valueRect !== undefined) {
                const mouseXDelta = event.clientX - valueRect.left - drag.left;
                const mouseYDelta = event.clientY - valueRect.top - drag.top;
                const { x: renderedDeltaX, y: renderedDeltaY } = pixelsToMeters(
                    mouseXDelta,
                    mouseYDelta,
                    drag.startPlace.z,
                    renderedFocus.z,
                );

                const newX = twoDigits(drag.startPlace.x + renderedDeltaX);
                const newY = twoDigits(drag.startPlace.y - renderedDeltaY);

                // If drawing, gather points into component state and nothing else. The
                // painting feature this replaces re-serialized the whole stroke to source,
                // re-parsed it, and committed a project revision on every sample; the stroke
                // reaches the program once, on release, in commitStroke below.
                if (editable && drawing?.armed) {
                    // The first move past the sample distance is what makes this a drag; until
                    // then the press is still a click that will place a single point.
                    if (
                        !drawing.dragging &&
                        shouldSample(
                            [drawing.pressed ?? { x: newX, y: newY }],
                            {
                                x: newX,
                                y: newY,
                            },
                        )
                    )
                        drawing.beginDrag();
                    if (drawing.dragging) drawing.extend({ x: newX, y: newY });
                }
                // If panning, move focus
                else {
                    // Decide: move a selected movable output, or pan the stage focus.
                    // A "movable" output is a non-Stage output selected while paused and
                    // editable. Everything else — an empty selection, a selected Stage, or
                    // play mode (read-only) — falls through to panning. This is what lets the
                    // audience click to SELECT the Stage and still drag to PAN it during a
                    // pause, and keeps panning (but not editing) available during play.
                    const outputs = selection?.getOutput(project) ?? [];
                    const selected = outputs[0];
                    const movable =
                        editable &&
                        !evaluator.isPlaying() &&
                        selected !== undefined &&
                        !selected.is(
                            project.shares.output.Stage,
                            project.getNodeContext(selected),
                        );
                    if (movable) {
                        // A press only becomes a move once it has travelled far enough;
                        // otherwise a click's incidental jitter revises the program. The
                        // deltas here are already the pixels travelled since pointerdown.
                        if (
                            movingOutput ||
                            exceedsMoveThreshold(
                                mouseXDelta,
                                mouseYDelta,
                                event.pointerType,
                            )
                        ) {
                            movingOutput = true;
                            // Tell the stage a move is under way, so it can show the
                            // grid faintly for positioning clarity. This used to
                            // force the creator's own grid toggle on and never
                            // restore it — and now that the toggle governs whether
                            // moving snaps, flipping it silently would change what
                            // the gesture does.
                            selection?.setMoving(true);
                            // Snap to the grid and to what else is on stage, unless
                            // Alt is held, which is how a creator places freely.
                            const target = snapDrag(newX, newY, event.altKey);
                            // Defer the revise to one-per-frame (flushed on release); the latest target
                            // wins. Resolves the outputs fresh at flush time (robust to re-mount).
                            scheduleMove(target.x, target.y);
                            event.stopPropagation();
                        }
                    } else if (stage && drag.startOffset && mayPan(event)) {
                        const scale = rootScale(0, renderedFocus.z);
                        // Scale down the mouse delta and offset by the drag starting point.
                        // This adjusts the audience's offset rather than the camera itself,
                        // so panning composes with a program that moves its own camera.
                        stage.setOffset(
                            renderedDeltaX / scale + drag.startOffset.x,
                            renderedDeltaY / scale + drag.startOffset.y,
                            drag.startOffset.zoom,
                        );
                        event.stopPropagation();
                    }
                }
            }
        }

        // A gesture that is driving the camera doesn't also drive the program.
        if (!panningCamera) reactPointerStream(event);
    }

    /** Whether this drag may pan the camera. While playing, a plain drag is the program's
     *  input (Pointer, Placement), so panning with it would fight the project; shift opts
     *  in, matching shift+wheel to zoom, and two fingers pan on touch. Consulted by both
     *  the pointer-down setup and the move handler, which must agree. */
    function mayPan(event: PointerEvent) {
        return !evaluator.isPlaying() || event.shiftKey;
    }

    /** Report the pointer's stage position to any Pointer stream. Called on both
     * move and down, so a touch tap (which may fire no move) still tells the
     * project where it landed. */
    function reactPointerStream(event: PointerEvent) {
        const pointerStreams = evaluator.getBasisStreamsOfType(Pointer);
        if (valueView && evaluator.isPlaying() && pointerStreams.length > 0) {
            const valueRect = valueView.getBoundingClientRect();
            if (valueRect !== undefined) {
                // Pointer position in pixels from the centre of the tile, then through the
                // renderer's own inverse transform. Doing this arithmetic by hand here is
                // what previously reported y off by twice the camera's y.
                const position = screenToStage(
                    event.clientX - valueRect.left - valueRect.width / 2,
                    event.clientY - valueRect.top - valueRect.height / 2,
                    renderedFocus?.x ?? 0,
                    renderedFocus?.y ?? 0,
                    renderedFocus?.z ?? 0,
                );

                evaluator.singletonReact(Pointer, (stream) =>
                    stream.react(position),
                );
            }
        }
    }

    function handlePointerUp(event: PointerEvent) {
        // Remove this event from the event cache.
        const index = pointersByIndex.findIndex(
            (ev) => ev.pointerId === event.pointerId,
        );
        if (index >= 0) pointersByIndex.splice(index, 1);
        // Rset the distance once the number of pointers is less than 2.
        if (pointersByIndex.length < 2) {
            cancelGesture();
        }

        // Apply the final pending move synchronously so release never drops the last frame, then
        // cancel any scheduled frame. Done before clearing `interacting` so the deferred conflict /
        // concept-index work (gated on it in ProjectView) flushes once against the final project.
        flushMove();
        cancelScheduledMove();

        drag = undefined;
        movingOutput = false;
        stopSnapping();
        endPointerStroke();
        selection?.setInteracting(false);

        releaseButton();
    }

    function releaseButton() {
        if (!buttonDown) return;
        buttonDown = false;
        if (evaluator.isPlaying())
            evaluator.singletonReact(Button, (stream) => stream.react(false));
    }

    /** A press that began on the stage can end anywhere, and the stage never
     *  sees a release outside it, which left Button down. A release on the
     *  stage has already cleared the flag by the time this bubbles here. */
    function handleWindowPointerUp() {
        releaseButton();
    }

    function cancelGesture() {
        panningCamera = false;
        startDifference = undefined;
        startMidpoint = undefined;
        startGestureOffset = undefined;
        pointersByIndex = [];
    }

    function handlePointerLeave() {
        cancelGesture();
    }

    /**
     * Given a pointer event, finds the nearest output under the mouse and adds it to the project selection
     * if so.
     */
    function selectPointerOutput(event: PointerEvent | MouseEvent): boolean {
        if (selection === undefined) return false;
        // Never change the selection while a handle drag is in progress — the drag depends on it.
        if (selection.dragging) return true;
        // If we found the node in the project, add it to the selection.
        const nodeID = getOutputNodeIDUnderPointer(event);
        const evaluate = getOutputNodeFromID(nodeID);
        if (evaluate) {
            // If the shift key is down
            let newSelection: Evaluate[];
            if (event.shiftKey) {
                const output = selection.getOutput(project);
                const index = output.indexOf(evaluate);
                // If it's in the set, remove it.
                if (index >= 0) {
                    newSelection = [
                        ...output.slice(0, index),
                        ...output.slice(index + 1),
                    ];
                } else {
                    newSelection = [...output, evaluate];
                }
            }
            // Otherise, set the selection to the selection.
            else newSelection = [evaluate];

            // Update the selection
            selection.setPaths(project, newSelection, 'output');
            // Erase the selected phrase.
            selection.setPhrase(null);

            // Focus it too, for keyboard output.
            const outputView = valueView?.querySelector(
                `[data-node-id="${evaluate.id}"`,
            );

            if (outputView instanceof HTMLElement)
                setKeyboardFocus(
                    outputView,
                    'Focusing output on output selection',
                );
        }
        // Something IS under the pointer, but we can't find it in this project.
        // That isn't a click on the background, so don't answer it by replacing
        // the creator's selection with the Stage or with nothing — report it and
        // leave the selection alone.
        else if (nodeID !== undefined) return false;
        // Nothing under the pointer: select the explicit Stage (so it's still editable in
        // the palette), or clear when the stage is implicit and has no node to select.
        else {
            const stageNode = stageValue?.explicit
                ? getOutputNodeFromID(stageValue.value.creator.id)
                : undefined;
            selection.setPaths(project, stageNode ? [stageNode] : [], 'output');
        }

        return true;
    }

    /** Double-click selects the output under the pointer and explicitly opens the palette for it.
     *  (A phrase consumes dblclick for text editing before this fires, so this applies to shapes,
     *  groups, and the stage.) Read-only during play. */
    function handleDoubleClick(event: MouseEvent) {
        if (evaluator.isPlaying() || !selectable) return;
        selectPointerOutput(event);
        revealPalette?.();
    }

    function pixelsToMeters(mx: number, my: number, z: number, focusZ: number) {
        const scale = rootScale(z, focusZ);
        return { x: mx / PX_PER_METER / scale, y: my / PX_PER_METER / scale };
    }

    function twoDigits(num: number): number {
        return Math.round(100 * num) / 100;
    }

    function getOutputNodeIDUnderPointer(
        event: PointerEvent | MouseEvent,
    ): number | undefined {
        // Find the nearest .output element and get its node-id data attribute.
        // Accept any Element here, not just HTMLElement: clicks landing on
        // inline SVG (e.g. a custom character glyph rendered by CharacterView)
        // return SVGElements, which still support .closest() and walk up to
        // the enclosing .phrase div correctly.
        const element = document.elementFromPoint(event.clientX, event.clientY);
        return getOutputNodeIDFromElement(element?.closest('.output') ?? null);
    }
    function recordSelection(event: Event) {
        if (stageValue === undefined) return;

        // A keyboard or pointer event's target may be the document itself, or
        // a glyph's SVG element, which carries data attributes as an HTML one does.
        const target = event.target;
        if (!(target instanceof HTMLElement) && !(target instanceof SVGElement))
            return;
        // The target is often a span inside the output (a language run, an emoji
        // run), so read the name from the output that contains it.
        const enclosing = target.closest('.output');
        const output =
            enclosing instanceof HTMLElement || enclosing instanceof SVGElement
                ? enclosing
                : target;
        // Was the target clicked on output with a name? Add it to choice streams.
        const name = output.dataset.name;
        const selectable = output.dataset.selectable === 'true';
        const selection =
            selectable && name
                ? name
                : stageValue.selectable
                  ? stageValue.getName()
                  : undefined;
        if (selection) {
            evaluator.singletonReact(Choice, (stream) =>
                stream.react(selection),
            );
            event.stopPropagation();
        }
    }

    function getFocusableOutput() {
        return valueView
            ? Array.from(valueView.querySelectorAll('.output[tabindex="0"'))
            : [];
    }

    function getMeasuredFocusableOutput(center: [number, number]) {
        return getFocusableOutput().map((focusable) => {
            const rect = focusable.getBoundingClientRect();
            const distance = DOMRectDistance(center, rect);
            return {
                view: focusable,
                rect,
                distance,
            };
        });
    }

    function getOutputNodeIDFromFocus(): number | undefined {
        const focus = document.activeElement;
        if (!(focus instanceof HTMLElement)) return undefined;
        return getOutputNodeIDFromElement(focus);
    }

    function getOutputNodeIDFromElement(
        element: Element | null,
    ): number | undefined {
        if (!(element instanceof HTMLElement)) return;
        const nodeIDString = element.dataset.nodeId;
        if (nodeIDString === undefined) return;
        const nodeID = parseInt(nodeIDString);
        if (isNaN(nodeID)) return;
        return nodeID;
    }

    function getOutputNodeFromID(
        nodeID: number | undefined,
    ): Evaluate | undefined {
        if (nodeID === undefined) return undefined;

        // The stage's data-node-id attributes are written from the EVALUATOR's
        // project, but this project is the current one, and the two are only in
        // step when the evaluator has been rebuilt — which is deferred while the
        // creator is typing. So an id missing here may still name output that is
        // on stage: find it where it was rendered from and follow its path here.
        const node = resolveAcrossProjects(evaluator.project, project, nodeID);
        return node instanceof Evaluate ? node : undefined;
    }

    function ignore() {
        ignored = true;
        setTimeout(() => (ignored = false), $animationFactor * 100);
    }

    let priorFocusRect: DOMRect | undefined = undefined;

    // Keep track of the focus rect on the currently focused element so we
    // can track the nearest focused element after an update.
    $effect.pre(() => {
        const focus = document.activeElement;
        if (
            focus &&
            valueView &&
            (valueView === focus || valueView.contains(focus))
        )
            priorFocusRect = focus.getBoundingClientRect();
    });

    // After any update, set focus on the output nearest to the prior focus rect.
    $effect(() => {
        // Did the body get focus after the update? Focus on the nearest view in output.
        if (
            interactive &&
            document.activeElement === document.body &&
            priorFocusRect &&
            valueView
        ) {
            const focusable = getMeasuredFocusableOutput(
                DOMRectCenter(priorFocusRect),
            );
            // Pick the closest view to focus
            let output: HTMLElement | undefined = undefined;
            if (focusable.length > 0) {
                const candidate = focusable.sort(
                    (a, b) => a.distance - b.distance,
                )[0]?.view;
                if (candidate instanceof HTMLElement) output = candidate;
            }
            // A program that reads keys needs the sink focused, not the stage:
            // focusing the stage instead is what leaves the on-screen keyboard
            // down after a stray blur.
            if (keyboardInputView && (keys || placements))
                setKeyboardFocus(
                    keyboardInputView,
                    'Output lost focus, restoring the keyboard sink',
                );
            else if (output)
                setKeyboardFocus(
                    output,
                    'Output lost focus, focusing on the closest focusbale output on stage',
                );
            else if (valueView)
                setKeyboardFocus(
                    valueView,
                    'Output lost focus, focusing on value output',
                );
        }
    });

    // The board shows the first display the stage holds, but only while playing:
    // a paused stage being scrubbed through its past is a preview, as with speech.
    let microBitLights = $derived(stageValue?.getMicroBitLights()[0]);
    $effect(() => {
        if (interactive && playing && microBitLights !== undefined)
            showMicroBitLights(microBitLights.matrix);
    });

    // Collect all Say outputs from the stage each evaluation, ignoring blank
    // text so a conditional that evaluates to Say('') stays silent. A `Say` a
    // `Phrase`'s speech bubble carries is spoken alongside them, on the same
    // source so there is still one queue and one cancellation scope, but it
    // isn't captioned: the bubble is already its visual rendering, attached to
    // the speaker, which is better than the floor band this stands in for.
    let says = $derived(
        [
            ...(stageValue?.getSays() ?? []).map((say) => ({
                say,
                captioned: true,
            })),
            ...(stageValue?.getBubbleSays() ?? []).map((say) => ({
                say,
                captioned: false,
            })),
        ].filter(({ say }) => say.text.text.trim().length > 0),
    );

    // Keep the bus in step with the viewer's chosen voice. It lives here
    // because the bus deliberately can't read settings itself — it's reachable
    // from the music player, which must not pull in the database.
    $effect(() => {
        speech.prefer($voice ?? undefined);
    });

    /** Text of the utterances we most recently started speaking, to avoid restarting them. */
    let lastSpoken = '';

    /** The performance that text was spoken for. A newly begun performance — the
     *  program restarted, or played again after an edit — speaks even when its text is
     *  identical; resuming a paused one, or returning from the debugger, does not. This
     *  lives beside the text rather than replacing it because both are needed: text alone
     *  misses a restart, and the performance alone misses a stream that changes what is
     *  said. */
    let lastSpokenPerformance: number | undefined = undefined;

    /** Whether this stage is the one that last spoke. `SaySource` is shared by
     *  every stage on the page, so a silent preview must not cancel another's. */
    let spoke = false;

    // Speak the queued Say outputs, but only when the text actually changes.
    // Programs driven by streams re-evaluate constantly, so restarting speech
    // on every evaluation would cancel each utterance before it finished.
    $effect(() => {
        const currentSays = says;

        // A new performance can land on identical text and the same evaluator, so the
        // performance is the only thing that changed; the evaluation store carries it.
        const performance = $evaluation?.performance;

        const signature = currentSays
            .map(
                ({ say }) =>
                    `${say.text.language?.getBCP47() ?? ''}:${say.text.text}`,
            )
            .join('\n');

        // Speech is a live output, so only speak while playing; the initial (paused)
        // evaluation still populates says. Cancel anything mid-flight when paused and record
        // nothing — recording here is what would break a rewind, since a scrub fires many
        // replays while paused and only the state on resuming play should decide.
        // (Every other input here guards the same way.) A surface without
        // `sound` is silent like its music, or every docs example with a Say
        // would speak as the page loads.
        if (!playing || !sound) {
            if (spoke) speech.cancel(SaySource);
            spoke = false;
            return;
        }

        // Same text, and still the same performance? Let whatever is speaking continue.
        if (signature === lastSpoken && performance === lastSpokenPerformance)
            return;
        lastSpoken = signature;
        lastSpokenPerformance = performance;

        // Nothing to say now, but don't interrupt what's still being spoken.
        // Resetting the signature means the same text can be spoken again later.
        if (currentSays.length === 0) return;

        // Untagged text is in the language the program chose its text in, and
        // only failing that the reader's (#111).
        const evaluationLocale = evaluator.getLocaleIDs()[0];
        const lang =
            evaluationLocale !== undefined
                ? toBCP47(evaluationLocale)
                : $locales.getLanguages()[0];

        // The bus chains these itself and cancels what this source had
        // pending, which is what the hand-rolled `onend` chain here used to do
        // — except that it cancelled every other source's speech along with it.
        spoke = true;
        speech.speak(
            SaySource,
            currentSays.flatMap(({ say, captioned }) =>
                sayUtterances(SaySource, say.text, captioned, lang),
            ),
        );
    });

    // Collect the music on stage each evaluation, the way says are collected
    // above. Music is frozen while paused or stepping, so a stage being read
    // with the caret and echo announcements is never played over — and picks up
    // where it stopped when the stage plays again.
    // The Music output is kept alongside the data the player takes, since it is
    // the only thing that still knows which expression wrote each note.
    let musicOutput = $derived(stageValue?.getMusic() ?? []);
    let musics = $derived(musicOutput.map((music) => music.toData()));

    /** The music the stage's poses can strike. Never handed to the player — a
     *  pose's music is present only for the instant it is struck — but the things
     *  that ask *whether a project makes sound at all* have to count it: which
     *  recordings to fetch, whether to say they're still loading, and which
     *  expression a sounding note came from. */
    let poseMusicOutput = $derived(
        stageValue === undefined ? [] : stagePoseMusic(project, stageValue),
    );

    /**
     * The expressions that determined the notes sounding right now, for the
     * editor to highlight. Resolved here because this is what holds the `Music`
     * output the player's track/note positions index into; the player itself
     * stays on plain data.
     */
    const soundingNodes = getSoundingNodes();
    $effect(() => {
        if (!interactive || soundingNodes === undefined) return;
        const sounding = $soundingNotes;
        const byName = new Map(
            [...musicOutput, ...poseMusicOutput].map((music) => [
                music.getName(),
                music,
            ]),
        );
        const nodes = new Set<Node>();
        for (const [name, notes] of sounding) {
            const music = byName.get(name);
            if (music === undefined) continue;
            for (const { track, note } of notes) {
                const creator = music.tracks[track]?.notes[note]?.creator;
                if (creator !== undefined) nodes.add(creator);
            }
        }
        // Publish only on change: this can tick every 25ms, and each publish
        // re-runs the editor's whole project-highlight pass.
        soundingNodes.update((current) =>
            current.size === nodes.size &&
            [...nodes].every((node) => current.has(node))
                ? current
                : nodes,
        );
    });

    /** Tracks as well as musics, because the renderings disagree about what
     *  counts as present — see `musicFloorHeight`. */
    let musicTracks = $derived(
        musics.reduce((total, music) => total + music.tracks.length, 0),
    );

    /** How far above the stage floor the caption and key pad stand: clear of a
     *  rendering that must not be drawn over, flush with the floor otherwise. */
    let bandFloor = $derived(
        musicFloorHeight($musicVisualization, {
            musics: musics.length,
            tracks: musicTracks,
        }),
    );

    /** The performance the music was last reconciled for, so a new one restarts a
     *  piece that already played to its end. */
    let lastSoundedPerformance: number | undefined = undefined;

    /** Acquired lazily, so a stage with no music never builds an AudioContext. */
    let musicHandle: ReturnType<typeof acquireMusicPlayer> | undefined =
        undefined;
    /** The evaluator the handle was acquired for. Beats are delivered to *that*
     *  evaluator's streams, and previews swap in a fresh evaluator when the
     *  viewer presses play — so a handle held past that swap sends every beat to
     *  a discarded evaluator and @Beat never fires, while the sound plays on. */
    let musicEvaluator: Evaluator | undefined = undefined;

    /** The step this stage has already told the player about. Everything the
     *  evaluator recorded after it is an evaluation no frame ever showed. */
    let lastMusicStep: number | undefined = undefined;

    /** Whether this project ever writes a @Music.replay. Recovering missed
     *  evaluations costs a stage rebuild each, and only replay can need them. */
    let replays = $derived(
        source !== undefined && projectReplaysMusic(project),
    );

    /**
     * Pose music struck this instant, awaiting the one update that delivers it.
     *
     * Plain maps, deliberately not `$state`: the music effect below both reads
     * the present list and this path clears it, and making either reactive is a
     * loop. Nothing a strike touches is read reactively.
     */
    let poseStruck: Map<string, MusicData> = new Map();
    /** How to take back each strike an animation has scheduled but not yet
     *  played, by output name, so a cancelled or paused animation can. Cancels
     *  rather than timer handles, since a strike can also be waiting on its
     *  instrument's recordings rather than on the clock. */
    let poseWaiting: Map<string, (() => void)[]> = new Map();

    /** Names of the pose music already described this performance. */
    let describedPoseMusic = new Set<string>();
    let describedPosePerformance: number | undefined = undefined;

    function cancelPoseStrikes(name: string) {
        for (const cancel of poseWaiting.get(name) ?? []) cancel();
        poseWaiting.delete(name);
    }

    function waitToStrike(name: string, cancel: () => void) {
        poseWaiting.set(name, [...(poseWaiting.get(name) ?? []), cancel]);
    }

    /**
     * Play what a pose carries, once, now.
     *
     * It rides the stage's own player rather than a bus of its own, so it is
     * scaled by the viewer's volume, ducked while something is speaking, held
     * under the same limiter, and heard by `@Beat` — none of which a second
     * player would give it. Two things about the data make it a *trigger*:
     *
     * `replay` is required, not decorative. `reconcile` checks it before
     * anything else, so a piece that has already played to its end restarts
     * instead of reading as `keep` — which is what would leave the second strike
     * and every one after it silent.
     *
     * `loop` is dropped. It defaults to true on every track, and a pose is an
     * instant with nothing that could ever say "stop looping now", so a looping
     * pose sound would outlive the moment that made it with no owner.
     */
    function strikePoseMusic(name: string, music: Music) {
        // Never reach the player when nothing can be heard: `audio.now()`
        // *constructs* the AudioContext, which a preview must never cause.
        if (
            musicHandle === undefined ||
            !playing ||
            !sound ||
            $isPreviewing ||
            evaluator.isInPast()
        )
            return;
        const data = music.toData();
        // A strike is present for one update and gone, so unlike music standing
        // on the stage it gets no second chance: the player defers a piece whose
        // recordings haven't arrived and replays the last update it was given,
        // and the next strike overwrites that. So wait here instead. This is the
        // ordinary case for the first sound of a freshly opened project, which
        // is exactly the one a creator is most likely to have written.
        if (!musicReady(data, (instrument) => samples.ready(instrument))) {
            for (const instrument of musicInstruments(data))
                samples.request(instrument);
            const stop = samples.observe(() => {
                if (!musicReady(data, (i) => samples.ready(i))) return;
                stop();
                strikePoseMusic(name, music);
            });
            waitToStrike(name, stop);
            return;
        }
        poseStruck.set(data.name, {
            ...data,
            replay: true,
            tracks: data.tracks.map((track) => ({ ...track, loop: false })),
        });
        const mark = evaluator.getStepIndex();
        musicHandle.player.update(
            scaleMusic([...musics, ...poseStruck.values()]),
            true,
            mark,
            false,
        );
        // Cleared, not handed back in a second update: the next ordinary one
        // omits it, and a non-looping music that leaves the stage *drains* —
        // it plays to its own end rather than being cut off. Leaving it in the
        // player's remembered last update is deliberate, and is what makes a
        // strike survive its own recordings still loading: the player defers a
        // piece whose instruments aren't ready and replays that update when they
        // arrive. Delivering the list without it, which is the obvious thing to
        // do here, threw the deferred sound away instead — the first strike of a
        // freshly opened project, every time.
        poseStruck.clear();
        describePoseMusic(music, data.name);
    }

    /** Describe a pose sound that can't be heard, once per performance — the
     *  cadence the `Say` caption uses, and the only honest one here: nothing
     *  about a repeated ding varies between two firings, so a live region would
     *  go quiet after the first anyway. */
    function describePoseMusic(music: Music, name: string) {
        const performance = $evaluation?.performance;
        if (performance !== describedPosePerformance) {
            describedPosePerformance = performance;
            describedPoseMusic.clear();
        }
        if (
            !($musicVolume === 0 || audio.isSuspended()) ||
            announce === undefined ||
            !$announce ||
            describedPoseMusic.has(name)
        )
            return;
        describedPoseMusic.add(name);
        const text = music.description?.text ?? music.getDescription($locales);
        if (text.length > 0)
            $announce('music-description', $locales.getLanguages()[0], text);
    }

    // Schedule what each animation's poses strike. The animation layer reports
    // only from `start()`, never from the per-frame `retarget()`, so a physics
    // stage never comes through here at all.
    $effect(() => {
        if (mini) return;
        const target = evaluator;
        return onPoseMusic(target, {
            started: (event) => {
                cancelPoseStrikes(event.name);
                for (const strike of event.strikes) {
                    if (strike.atMs <= 0)
                        strikePoseMusic(event.name, strike.music);
                    else {
                        const timer = setTimeout(
                            () => strikePoseMusic(event.name, strike.music),
                            strike.atMs,
                        );
                        waitToStrike(event.name, () => clearTimeout(timer));
                    }
                }
            },
            // Only what hasn't sounded yet: a piece already playing rings out,
            // the rule every other cut in the music subsystem follows.
            stopped: (name) => cancelPoseStrikes(name),
        });
    });

    /** The viewer's volume scales every music; muting is volume 0. */
    function scaleMusic(present: MusicData[]): MusicData[] {
        return present.map((music) => ({
            ...music,
            volume: music.volume * $musicVolume,
        }));
    }

    /**
     * Deliver the evaluations this stage never got to show.
     *
     * @Music.replay is true on exactly one evaluation, but a stage renders once
     * per frame and several evaluations can happen inside one — a @Collision or
     * @Beat is answered the instant it happens, and queued changes chain. The
     * flag would rise and fall between two frames and nothing would ever read
     * it, which is why a save that sounded in Football did not.
     *
     * Content needs no catching up: the newest snapshot is already right, and
     * replaying an older one would splice a stale edit over a current one. Only
     * the replays are delivered, and only ahead of the current snapshot.
     */
    function catchUpMusic(audible: boolean) {
        if (
            source === undefined ||
            musicHandle === undefined ||
            lastMusicStep === undefined ||
            evaluator.isInPast()
        )
            return;
        const missed = evaluator.getSourceValuesAfter(source, lastMusicStep);
        // The last is the one the current snapshot came from; it is delivered
        // below, in full, rather than here.
        const snapshots = missed.slice(0, -1).map((indexed) => ({
            stepNumber: indexed.stepNumber,
            musics:
                indexed.value === undefined
                    ? []
                    : (toStage(evaluator, indexed.value)
                          ?.getMusic()
                          .map((music) => music.toData()) ?? []),
        }));
        for (const replaying of missedReplays(snapshots))
            // Marked at the step it actually happened, so the editor's history
            // shows where the music was then. Never `beginning`: that is the
            // current snapshot's to report, and twice would restart it twice.
            musicHandle.player.update(
                scaleMusic(replaying.musics),
                audible,
                replaying.stepNumber,
                false,
            );
    }

    $effect(() => {
        // Re-run when the audio context resumes, so sound recovers on the
        // unlock gesture rather than on the next evaluation.
        $musicSuspended;
        const present = musics;
        // The music editor's preview takes over while it plays: both share one
        // audio context, and two transports at different positions sound like a
        // mistake. `update(…, false)` suspends rather than stops, so the stage
        // picks up where it was when the preview lets go.
        const audible = playing && sound && !$isPreviewing;
        // A mini preview shows an *unselected* source on the very same
        // evaluator as the stage, and the player registry is keyed by
        // evaluator — so a preview that drove it would be telling the stage's
        // own player to stop, over and over, about music it isn't showing.
        // Previews are never audible anyway; only the stage speaks for it.
        if (mini) return;
        if (musicHandle !== undefined && musicEvaluator !== evaluator) {
            musicHandle.release();
            musicHandle = undefined;
            musicEvaluator = undefined;
            for (const name of [...poseWaiting.keys()]) cancelPoseStrikes(name);
        }
        // A project whose only sound is a pose's still needs a player — but it
        // needs one no earlier than a project whose music stands on the stage,
        // and the player builds no AudioContext until something actually plays.
        if (
            present.length === 0 &&
            poseMusicOutput.length === 0 &&
            musicHandle === undefined
        )
            return;
        if (musicHandle === undefined) {
            musicHandle = acquireMusicPlayer(evaluator);
            musicEvaluator = evaluator;
            // No catching up on the first pass with a new player. An edit
            // replays every recorded input into a replacement evaluator, so a
            // stage that caught up from the start of that history would fire
            // every past replay at once; the cursor below starts it from here.
        } else if (replays && audible) untrack(() => catchUpMusic(audible));
        lastMusicStep = evaluator.getStepIndex();
        const scaled = scaleMusic(present);
        // The step index says where in its own history this evaluation sits, so
        // a creator stepping backwards can be shown where the music was then.
        // A new performance re-sounds a one-shot score, the way it re-speaks a
        // Say; resuming a paused one picks the piece up mid-phrase instead.
        const beginning = $evaluation?.performance !== lastSoundedPerformance;
        lastSoundedPerformance = $evaluation?.performance;
        musicHandle.player.update(
            scaled,
            audible,
            evaluator.getStepIndex(),
            beginning,
        );
    });

    $effect(() => {
        musicHandle?.player.setDucking($shouldDuckMusic, $musicDucking);
    });

    let needsSoundGesture = $derived(
        playing && sound && musics.length > 0 && $musicSuspended && !mini,
    );

    /** Names of the music we've already described, so a description — which
     * is constant text — is spoken once per entry rather than repeating
     * inaudibly on every evaluation. */
    let describedMusic = new Set<string>();

    // Describe music that can't be heard, so it is never silent in both
    // channels at once. Silence while it plays audibly: the sound is the
    // description.
    $effect(() => {
        const present = stageValue?.getMusic() ?? [];
        const inaudible = $musicVolume === 0 || audio.isSuspended();
        const names = new Set(present.map((music) => music.getName()));
        for (const name of describedMusic)
            if (!names.has(name)) describedMusic.delete(name);
        if (!playing || !inaudible || announce === undefined || !$announce)
            return;
        for (const music of present) {
            const name = music.getName();
            if (describedMusic.has(name)) continue;
            describedMusic.add(name);
            // A creator's description wins over the generated one, as it
            // does for every other output.
            const text =
                music.description?.text ?? music.getDescription($locales);
            if (text.length > 0)
                $announce(
                    'music-description',
                    $locales.getLanguages()[0],
                    text,
                );
        }
    });

    onDestroy(() => {
        // Only this view's says: a cancel that reached every source would
        // silence music still playing elsewhere on the page.
        speech.cancel(SaySource);
        for (const name of [...poseWaiting.keys()]) cancelPoseStrikes(name);
        musicHandle?.release();
        musicHandle = undefined;
        musicEvaluator = undefined;
    });
</script>

<!--
    iOS Safari keeps document.activeElement across a backgrounded tab (switching
    apps, locking the device) even though the on-screen keyboard is gone. On
    return, setKeyboardFocus's "already focused" short-circuit skips .focus(), so
    the keyboard never comes back until the creator taps something else first.
    Blurring on visibility change resets that so the next tap focuses cleanly.
    Same fix as the editor's textarea.
-->
<svelte:document
    onvisibilitychange={() => {
        if (
            document.hidden &&
            keyboardInputView &&
            document.activeElement === keyboardInputView
        )
            keyboardInputView.blur();
        // A key held while the page is hidden never sends its key up.
        if (document.hidden && interactive) releaseHeldKeys();
    }}
/>
<svelte:window
    onblur={interactive
        ? () => {
              releaseHeldKeys();
              releaseButton();
          }
        : null}
    onpointerup={interactive ? handleWindowPointerUp : null}
/>

<section
    class="output"
    data-testid="output"
    data-uiid="stage"
    role="group"
    aria-label={$locales.getPrimaryPlainText((l) => l.ui.output.label)}
    aria-describedby={$evaluation?.playing === false &&
    !drawing?.armed &&
    inspecting
        ? 'output-multiselect-help'
        : null}
    class:mini
    class:editing={$evaluation?.playing === false &&
        !drawing?.armed &&
        inspecting}
    class:selected={stageValue &&
        stageValue.explicit &&
        stageValue.value.creator instanceof Evaluate &&
        selection !== undefined &&
        selection.includes(stageValue.value.creator, project)}
>
    {#if $evaluation?.playing === false && !drawing?.armed && selectable}
        <span id="output-multiselect-help" class="visually-hidden"
            ><LocalizedText path={(l) => l.ui.output.multiselect} /></span
        >
    {/if}
    <!-- The stage is an input surface that forwards pointer/key events to the
         running program's stream inputs (Key, Pointer, Button), not a control
         with a matching ARIA role; it is keyboard-operable via its tabindex
         and key handlers, and described to screen readers by the live region
         and labels within. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        class="value"
        class:ignored
        class:typing
        style:color-scheme={scheme}
        tabIndex="0"
        bind:this={valueView}
        onkeydown={interactive ? handleKeyDown : null}
        onkeyup={interactive ? handleKeyUp : null}
        ondblclick={interactive ? handleDoubleClick : null}
        onwheel={interactive ? handleWheel : null}
        onpointerdown={(event) => {
            event.stopPropagation();
            if (interactive) handlePointerDown(event);
        }}
        onmousedown={(event) => {
            // iOS Safari fires a synthetic mousedown after touchend even though
            // we handled the gesture with pointer events, and that mousedown's
            // default action blurs the programmatically focused keyboard sink —
            // which is what dismisses the on-screen keyboard a moment after a
            // tap. preventDefault on pointerdown does not suppress it, so it has
            // to be cancelled here. Same fix as the editor's textarea.
            //
            // Gated on touch: this used to cancel EVERY mousedown, and since a
            // mousedown's default action is what begins a drag-selection, it
            // made all output text unselectable with a mouse. Real mouse and pen
            // input is already fully handled by pointerdown, so the gate costs
            // the iOS fix nothing.
            if (lastPointerType === 'touch') event.preventDefault();
        }}
        onpointerup={interactive ? handlePointerUp : null}
        onpointercancel={interactive ? handlePointerUp : null}
        onpointermove={interactive ? handlePointerMove : null}
        onpointerleave={interactive ? handlePointerLeave : null}
    >
        <!-- Block until permissions/warnings are acknowledged AND any camera
             model finishes downloading. The download runs in parallel with the
             permission prompt (see the prefetch effect), so its progress shows
             alongside the permission ask rather than only after Start. -->
        <!-- Evaluators start without a user gesture, so a stage that plays
             music on load usually finds the audio context suspended. The
             gesture latch resumes it on the next click or key anywhere in the
             app; this is the visible way out when no gesture comes. -->
        <!-- The audience's own pan or zoom can leave the stage looking empty, with nothing
             to say why. This says why, and offers the way back. It exists only while their
             adjustment is what is hiding things, and pressing it clears that adjustment —
             so it can never sit over content a viewer is unable to uncover. -->
        {#if needsSoundGesture || contentHidden}
            <div class="stage-overlays">
                {#if needsSoundGesture}
                    <ButtonWidget
                        tip={(l) => l.ui.output.sound.enable}
                        action={() => void audio.resume()}
                        ><LocalizedText
                            path={(l) => l.ui.output.sound.enable}
                        /></ButtonWidget
                    >
                {/if}
                {#if contentHidden}
                    <div class="content-hidden" data-uiid="stageContentHidden">
                        <Note center
                            ><LocalizedText
                                path={(l) => l.ui.output.hidden.message}
                            /></Note
                        >
                        <ButtonWidget
                            uiid="stageShowEverything"
                            background
                            tip={(l) => l.ui.output.hidden.show}
                            action={() => stage?.resetFocus()}
                            ><LocalizedText
                                path={(l) => l.ui.output.hidden.show}
                            /></ButtonWidget
                        >
                    </div>
                {/if}
            </div>
        {/if}
        {#if missingMicroBit !== undefined && downloading === undefined}
            <StartGate
                warnings={[missingMicroBit]}
                blocks={[]}
                connecting={$MicroBitLinkingStore}
                onstart={() => void connectMicroBit()}
                start={{
                    label: (l) => l.ui.output.microbit.retry.label,
                    tip: (l) => l.ui.output.microbit.retry.tip,
                    testid: 'microbit-connect',
                }}
                others={[
                    {
                        label: (l) => l.ui.output.microbit.without.label,
                        tip: (l) => l.ui.output.microbit.without.tip,
                        action: declineMicroBit,
                        testid: 'microbit-without',
                    },
                    setUpBoard,
                ]}
            />
        {:else if needsGate || downloading !== undefined}
            <StartGate
                warnings={needsGate ? gateWarnings : []}
                blocks={needsGate ? blocks : []}
                onstart={handleStart}
                connecting={needsGate &&
                    pendingMicroBit &&
                    $MicroBitLinkingStore}
                {downloading}
                start={needsGate && pendingMicroBit
                    ? {
                          label: (l) => l.ui.output.microbit.start.label,
                          tip: (l) => l.ui.output.microbit.start.tip,
                          testid: 'start-gate-start',
                      }
                    : undefined}
                others={needsGate && pendingMicroBit ? [setUpBoard] : []}
            />
            <!-- If there's an exception, show that. -->
        {:else if exception !== undefined}
            <div class="message exception" class:mini data-uiid="exception"
                >{#if mini}!{:else}<h2
                        ><MarkupHTMLView
                            inline
                            markup={{
                                perLocale: (l) =>
                                    exception.getExceptionDescription(l),
                            }}
                        /></h2
                    ><Speech
                        eyes
                        character={index?.getNodeConcept(exception.creator) ??
                            exception.creator.getCharacter($locales)}
                        invert
                    >
                        {#snippet content()}
                            {#if blockedSteps !== undefined && permissionException !== undefined}
                                {@const permission =
                                    permissionException.permission}
                                <MarkupHTMLView
                                    markup={[
                                        blockedSteps,
                                        {
                                            permission: $locales.getPlainText(
                                                (l) =>
                                                    l.ui.output.permission[
                                                        permission
                                                    ],
                                            ),
                                            retry: $locales.getPlainText(
                                                (l) =>
                                                    l.ui.output.permission
                                                        .retry,
                                            ),
                                        },
                                    ]}
                                />
                            {:else}
                                <MarkupHTMLView
                                    markup={{
                                        perLocale: (l) =>
                                            exception.getExplanation(l),
                                    }}
                                />
                            {/if}
                            {#if permissionException !== undefined && onretry !== undefined}
                                <div class="permission-retry">
                                    <ButtonUI
                                        tip={(l) =>
                                            l.ui.output.permission.retry}
                                        action={handleRetry}
                                        background
                                        testid="permission-retry"
                                    >
                                        <LocalizedText
                                            path={(l) =>
                                                l.ui.output.permission.retry}
                                        />
                                    </ButtonUI>
                                </div>
                            {/if}
                        {/snippet}</Speech
                    >
                {/if}
            </div>
            <!-- If there's no verse -->
        {:else if value === undefined}
            <div class="message evaluating" class:mini>◆</div>
            <!-- If there's a value, but it's not a stage, show that -->
        {:else if stageValue === undefined}
            <div class="message" class:mini>
                {#if mini}
                    <ValueView {value} interactive={false} />
                {:else}
                    <h2><LocalizedText path={value.getDescription()} /></h2>
                    <ValueView {value} inline={false} />
                    <!-- Data a program produced is worth taking out of Wordplay.
                         Never in `mini`, where there is no room and no reader. -->
                    <ValueExportButton {value} {project} />
                {/if}
            </div>
            <!-- Otherwise, show the Stage -->
        {:else}
            <StageView
                {project}
                {evaluator}
                stage={stageValue}
                background
                {adapting}
                bind:fit
                bind:grid
                bind:this={stage}
                bind:renderedFocus
                bind:focusAdjusted
                bind:zoom
                bind:contentHidden
                bind:outlineStatus
                interactive={!mini}
                {mini}
                {editable}
                inspectable={inspecting}
            />
        {/if}
        <!-- Paused watermark: covers both stage and non-stage value output (e.g. a
             live Time() value that stops updating), so the pause is explained
             wherever output renders. Suppressed on the gate, exception, and
             pre-evaluation states, where a different message already shows. -->
        {#if pauseOverlay && !playing && !needsGate && downloading === undefined && exception === undefined && value !== undefined}
            <div
                class="pause-overlay"
                aria-hidden="true"
                style:color={pauseColor}
            >
                <span class="pause-glyph"><Emoji text={PAUSE_SYMBOL} /></span>
            </div>
        {/if}
        <!-- One band along the stage floor holding everything that has to stay
             clear of the music: the Say caption, and the touch key pad under it.
             Stacked in one column rather than positioned separately, because
             both are variable height — the pad by how many keys a project uses,
             the caption by the viewer's size setting — and no pair of hand-tuned
             offsets survives both. Spanning the full stage rather than hugging
             its contents is what gives it a definite height, which is what lets
             the caption be capped as a fraction of the stage instead of in em
             that grow with the setting.

             Not in a mini preview, whose .value is position:static — an
             absolutely positioned band there would escape to an unrelated
             ancestor. Previews share the one global speech source with the real
             stage, and a pad there was never tappable anyway. -->
        {#if !mini}
            <div class="stage-floor-band" style:--floor={bandFloor}>
                <Caption />
                {#if keyPad !== undefined}
                    <KeyPadView analysis={keyPad} press={pressKey} />
                {/if}
            </div>
        {/if}
        <!-- Stage controls dock: stream status chips (Hand/Face loading, sensors) + keyboard input -->
        {#if musicLoadingLabel !== undefined || outlineLabel !== undefined || handLandmarkerStatus.loading || faceLandmarkerStatus.loading || objectDetectorStatus.loading || hasMicrophoneStream || hasCameraStream || (interactive && listensForKeys) || (interactive && microBitLights !== undefined)}
            <div class="stage-controls-dock">
                <!-- In the dock rather than the stage, so it stacks above the corner's
                     chips and monitors instead of drawing over them. -->
                {#if interactive && microBitLights !== undefined}
                    <MicroBitLightsView lights={microBitLights} />
                {/if}
                <!-- Corner status chips: Hand/Face loading indicators, sensor monitors -->
                {#if musicLoadingLabel !== undefined || outlineLabel !== undefined || handLandmarkerStatus.loading || faceLandmarkerStatus.loading || objectDetectorStatus.loading || hasMicrophoneStream || hasCameraStream}
                    <div class="stage-controls-row">
                        <!-- Sensor monitors (camera before microphone in visual order) -->
                        {#if hasCameraStream}
                            <SensorMonitor
                                kind="camera"
                                database={DB}
                                {evaluator}
                            />
                        {/if}
                        {#if hasMicrophoneStream}
                            <SensorMonitor
                                kind="microphone"
                                database={DB}
                                {evaluator}
                            />
                        {/if}
                        <!-- Why the music hasn't started yet. The player waits
                             for an instrument's recordings rather than
                             synthesizing a placeholder, so without this the
                             silence has no explanation. -->
                        {#if musicLoadingLabel !== undefined}
                            <span
                                class="pill stage-control-chip hand-loading"
                                title={musicLoadingLabel}
                                aria-label={musicLoadingLabel}
                                ><Emoji text="🔈" /></span
                            >
                        {/if}
                        <!-- Why output that collides by its letter shapes
                             hasn't started moving: physics waits for them. -->
                        {#if outlineLabel !== undefined}
                            <span
                                class="pill stage-control-chip"
                                class:outline-loading={outlineStatus ===
                                    'waiting'}
                                role="img"
                                title={outlineLabel}
                                aria-label={outlineLabel}
                                ><Emoji
                                    text={outlineStatus === 'waiting'
                                        ? '🔤'
                                        : '📦'}
                                /></span
                            >
                        {/if}
                        <!-- Model loading indicators -->
                        {#if handLandmarkerStatus.loading}
                            {@const label = modelLoadingLabel(
                                (l) => l.ui.output.download.hand,
                            )}
                            <span
                                class="pill stage-control-chip hand-loading"
                                title={label}
                                aria-label={label}><Emoji text="🖐" /></span
                            >
                        {/if}
                        {#if faceLandmarkerStatus.loading}
                            {@const label = modelLoadingLabel(
                                (l) => l.ui.output.download.face,
                            )}
                            <span
                                class="pill stage-control-chip face-loading"
                                title={label}
                                aria-label={label}><Emoji text="🙂" /></span
                            >
                        {/if}
                        {#if objectDetectorStatus.loading}
                            {@const label = modelLoadingLabel(
                                (l) => l.ui.output.download.objects,
                            )}
                            <span
                                class="pill stage-control-chip object-loading"
                                title={label}
                                aria-label={label}><Emoji text="📦" /></span
                            >
                        {/if}
                    </div>
                {/if}
                <!-- Hidden focus sink that lets Key/Placement streams receive keyboard events -->
                {#if interactive && listensForKeys}
                    <div class="keyboard">
                        <!-- With every key on screen, the on-screen keyboard
                             would only obstruct the stage; the field stays
                             focused so physical keyboards still work. A project
                             we couldn't fully bound keeps the keyboard even when
                             it has a pad, since the pad can't offer every key. -->
                        <input
                            type="text"
                            class="keyboard-input"
                            data-defaultfocus
                            inputmode={keyboardSuppressed ? 'none' : undefined}
                            aria-autocomplete="none"
                            autocapitalize="none"
                            spellcheck="false"
                            aria-label={$locales.getPrimaryPlainText(
                                (l) => l.ui.output.field.key.description,
                            )}
                            autocomplete="off"
                            autocorrect="off"
                            bind:this={keyboardInputView}
                        />
                    </div>
                {/if}
            </div>
        {/if}
    </div>
    <!-- Chat stream message field. It lives OUTSIDE .value so it escapes the pinned
         light color-scheme and follows the app theme like other chrome, and takes
         real layout space below the stage rather than floating over creator output. -->
    {#if chats}
        <form
            class="chat-footer"
            data-indicates-focus
            onsubmit={submitChatForm}
        >
            <TextField
                id="stage-chat"
                fill
                defaultFocus
                editable={playing}
                bind:text={chatText}
                bind:view={chatInputView}
                placeholder={(l) => l.ui.output.field.chat.placeholder}
                description={(l) => l.ui.output.field.chat.description}
            />
            <ButtonUI
                submit
                background
                active={playing}
                tip={(l) => l.ui.output.button.submit}
                action={submitChat}>↑</ButtonUI
            >
        </form>
    {/if}
</section>

<!-- Loaded only once asked for, so its USB library reaches no page that never sets up a board. -->
{#if settingUpMicroBit}
    {#await import('#components/output/MicroBitSetup.svelte') then { default: MicroBitSetup }}
        <MicroBitSetup
            bind:show={settingUpMicroBit}
            onconnect={(name) => void connectMicroBit(name)}
        />
    {/await}
{/if}

<style>
    /* Sits over the stage so it's reachable however the stage is laid out,
       and centred at the bottom so it doesn't cover the output. Stacked, since the
       sound latch and the off-stage hint can both be up at once. */
    .stage-overlays {
        position: absolute;
        bottom: var(--wordplay-spacing);
        inset-inline-start: 50%;
        transform: translateX(-50%);
        z-index: 2;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--wordplay-spacing);
    }

    .content-hidden {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--wordplay-spacing-half);
        padding: var(--wordplay-spacing);
        background: var(--wordplay-background);
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        border-radius: var(--wordplay-border-radius);
        max-width: 20em;
    }

    .output {
        transform-origin: top right;

        display: flex;
        flex-direction: column;
        justify-items: stretch;
        align-items: stretch;
        position: relative;
        height: 100%;

        flex-grow: 1;
    }

    /* Focus and selection feedback wrap the creator canvas only, not the
       chat footer chrome that sits below it in the same section. */
    .value:focus-within {
        outline: var(--wordplay-focus-width) solid var(--wordplay-focus-color);
        outline-offset: calc(-1 * var(--wordplay-focus-width));
    }

    /* Unified on-stage selection feedback for Phrase / Shape / Group, shown only
       when paused (.editing) and interactive. `.editing` requires the palette to
       be open, so these are the palette's chrome: with it closed the stage renders
       clean. Centralized here so the three views can't drift apart.

       Drawn on an ::after overlay rather than on the element itself because the
       overlay sits above the content, so an opaque Shape fill can't paint over it,
       and because keyboard focus owns the element's own box-shadow (below) — the
       overlay keeps these rings off that property instead of fighting it.

       The two states use different properties on purpose: unselected wants dashes,
       which only `outline` can draw, and selected wants a blurred glow, which only
       box-shadow can. So the selected rule must clear the outline, or the dashes
       show through underneath it. The glow itself — rounded rect, travelling
       highlight, and its reduced-motion fallback — is defined once as
       `.selection-glow` in app.html and shared with the editor, which marks the
       selected output's name the same way. */
    :global(.stage.editing.interactive .phrase::after),
    :global(.stage.editing.interactive .shape::after),
    :global(.stage.editing.interactive .group:not(.root)::after) {
        content: '';
        position: absolute;
        inset: 0;
        pointer-events: none;
        border-radius: var(--selection-radius);
        outline: var(--selection-ring-width) dashed
            var(--wordplay-inactive-color);
    }

    :global(.stage.editing.interactive .phrase.selected::after),
    :global(.stage.editing.interactive .shape.selected::after),
    :global(.stage.editing.interactive .group.selected::after) {
        /* The ring is an outline rather than the first box-shadow so it can be
           dashed, matching the editor's outline; the glow stays a shadow. */
        outline: var(--selection-ring-width) dashed var(--selection-color);
        box-shadow: 0 0 var(--selection-glow-blur) 0 var(--selection-color);
        animation: selectionglow calc(var(--animation-factor) * 3s) ease-in-out
            infinite;
        will-change: box-shadow;
    }

    /* The explicit Stage has no box of its own on the canvas — it *is* the canvas — so
       it's marked as a frame around the whole output view. Drawn inward on an overlay:
       `.value` clips its overflow, so an outward ring and blur would be cut away
       entirely, and an inset shadow on `.value` itself would be painted over by the
       stage's own background (a child). The overlay sits above that content. */
    .output.editing.selected > .value::after {
        content: '';
        position: absolute;
        inset: 0;
        z-index: 1;
        pointer-events: none;
        border-radius: var(--selection-radius);
        /* Drawn inward with a negative offset, since `.value` clips its
           overflow — an outline is what lets this dash like the rest. */
        outline: var(--selection-ring-width) dashed var(--selection-color);
        outline-offset: calc(-1 * var(--selection-ring-width));
        box-shadow: inset 0 0 var(--selection-glow-blur) 0
            var(--selection-color);
        animation: selectionglowinset calc(var(--animation-factor) * 3s)
            ease-in-out infinite;
        will-change: box-shadow;
    }

    /* A keyboard-focused output shows a SOLID focus ring drawn with box-shadow (a different property
       than the selection/selectable dashed `outline` above) so the two coexist — a focused AND
       selected output shows both. One ring, not two: it used to carry a background-coloured spacer
       so it wouldn't be mistaken for the selection ring beside it, but selection is dashed now and
       the two can't be confused, so the spacer only read as a second border. Rounded to match the
       selection radius, since the two sit against each other. box-shadow (like the outline) draws
       outside the box, so an opaque Shape fill can't paint over it. */
    :global(.stage.editing.interactive .phrase:focus-visible),
    :global(.stage.editing.interactive .shape:focus-visible),
    :global(.stage.editing.interactive .group:focus-visible:not(.root)) {
        border-radius: var(--selection-radius);
        box-shadow: 0 0 0 var(--wordplay-focus-width)
            var(--wordplay-focus-color);
    }

    /* Move cursor signals draggability (but not while editing a phrase's text). */
    :global(.stage.editing.interactive .phrase.selected:not(.entered)),
    :global(.stage.editing.interactive .shape.selected),
    :global(.stage.editing.interactive .group.selected) {
        cursor: move;
    }

    .value {
        /* The color scheme is declared inline from the canvas actually painted
           (see `scheme`, and StageView's own), so theme tokens and native inputs
           inside output resolve against the creator's background rather than the
           UI chrome around it. Absolute lch() program colors are unaffected
           either way. (On browsers without light-dark() the legacy @media dark
           fallback in app.html is global and can't be overridden per element —
           acceptable legacy degradation.) */

        transform-origin: top right;

        flex-grow: 1;

        display: flex;
        flex-direction: column;
        justify-content: stretch;
        align-items: stretch;
        position: relative;

        overflow: hidden;
        transition:
            ease-in-out background-color,
            filter,
            ease-in,
            height ease-in;
        transition-duration: calc(var(--animation-factor) * 250ms);

        /** Query the container size */
        container-type: inline-size;
    }

    .value.typing {
        filter: blur(1em);
    }

    /* Paused indicator: a small monochrome pause glyph pinned to the block-start
       inline-start corner (out of the way of centered output), a fixed 2em tall
       regardless of stage zoom, at 25% opacity. Its color is set inline to
       contrast with the output background. */
    .pause-overlay {
        position: absolute;
        inset-block-start: var(--wordplay-spacing);
        inset-inline-start: var(--wordplay-spacing);
        pointer-events: none;
        /* Above the stage HUD (.overlay-layer, z-index 10 in StageView) so the
           watermark isn't occluded; pointer-events:none keeps HUD controls usable. */
        z-index: 11;
        opacity: 0.25;
        line-height: 1;
    }

    .pause-glyph {
        /* Scale with the output view's width (cqi = 1% of the .value container's
           inline size) so it stays noticeable on large screens, with a 2em floor
           for small tiles and a ceiling so it never dominates an ultrawide view.
           Independent of stage zoom, which transforms content inside StageView. */
        font-size: clamp(2em, 9cqi, 10em);
        line-height: 1;
    }

    .mini {
        position: static;
        box-shadow: none;
        background-color: var(--wordplay-background);
        pointer-events: none;
        touch-action: none;
    }

    .message {
        display: flex;
        flex-direction: column;
        flex-grow: 1;
        padding: var(--wordplay-spacing);
        transform-origin: center;
        align-items: center;
        margin: auto;
        overflow: auto;
        padding-block-start: var(--wordplay-spacing-quad);
    }

    .message.mini {
        margin: 0;
        padding: 0;
        font-size: inherit;
        overflow: hidden;
        flex-direction: row;
        justify-content: center;
    }

    @keyframes jiggle {
        0% {
            transform: rotate(-1deg) translate(0, 0);
        }
        25% {
            transform: rotate(2deg) translate(0, -1px);
        }
        50% {
            transform: rotate(-3deg) translate(0, 2px);
        }
        75% {
            transform: rotate(-1deg) translate(0, -1px);
        }
        100% {
            transform: rotate(2deg) translate(0, 1px);
        }
    }

    .exception {
        color: var(--wordplay-background);
    }

    .exception :global(.value) {
        color: var(--wordplay-evaluation-color);
    }

    .permission-retry {
        margin-top: var(--wordplay-spacing-double);
        display: flex;
        justify-content: flex-start;
    }

    .stage-floor-band {
        position: absolute;
        inset-inline: 0;
        inset-block-start: 0;
        /* --floor is the height of a rendering that must not be drawn over, or
           0% when what's showing is ambient, off, or absent. */
        inset-block-end: var(--floor, 0%);
        display: flex;
        flex-direction: column;
        /* Contents pile on the floor; the band's height is only there to cap
           them. The caption sits above the pad because that is DOM order, and
           column layout is why they can never overlap however tall either is. */
        justify-content: flex-end;
        gap: var(--wordplay-spacing);
        padding: var(--wordplay-spacing);
        /* Deliberately no align-items: the default stretch is what gives the
           key pad's `.spread` row a full-stage width to space keys across. */
        /* Above the stage HUD (`.overlay-layer`, z-index 10 in StageView), or a
           project that draws there would bury its own caption and controls. */
        z-index: 11;
        /* The band covers the playfield, so it must not eat a tap; the keys
           inside opt back in themselves. */
        pointer-events: none;
    }

    .stage-controls-dock {
        position: absolute;
        inset-inline: 0;
        inset-block-end: 0;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        z-index: 1;
        pointer-events: auto;
    }

    .stage-controls-row {
        position: relative;
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--wordplay-spacing-half);
        padding: var(--wordplay-spacing);
        pointer-events: none;
    }

    .keyboard {
        width: 100%;
        outline: none;
        opacity: 0;
        display: flex;
        flex-direction: row;
        gap: 0;
    }

    .keyboard-input {
        pointer-events: none;
        touch-action: none;
        border: none;
        flex-grow: 1;
        font-size: var(--wordplay-font-size);
        padding-block: var(--wordplay-spacing);
        padding-inline: var(--wordplay-spacing);
    }

    .keyboard-input:focus {
        outline: none;
    }

    /* Stable chrome, matching the tile toolbar, so the field is legible over any stage background. */
    .chat-footer {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--wordplay-spacing);
        padding: var(--wordplay-spacing);
        background: var(--wordplay-background);
        border-block-start: solid var(--wordplay-border-color)
            var(--wordplay-border-width);
    }

    .ignored {
        animation: shake 1;
        animation-duration: calc(var(--animation-factor) * 100ms);
    }

    h2 {
        margin-top: var(--wordplay-spacing-double);
    }

    .stage-control-chip {
        justify-content: center;
        font-size: 1em;
    }

    /* Spin only while waiting, and with motion turned down, not at all. */
    .hand-loading,
    .face-loading,
    .object-loading,
    .outline-loading {
        animation: hand-loading-spin calc(var(--animation-factor) * 1.5s) linear
            infinite;
        display: inline-block;
        transform-origin: center;
    }

    @keyframes hand-loading-spin {
        from {
            transform: rotate(0deg);
        }
        to {
            transform: rotate(360deg);
        }
    }
</style>
