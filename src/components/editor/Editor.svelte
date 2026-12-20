<script module lang="ts">
    const SHOW_OUTPUT_IN_PALETTE = false;
</script>

<!-- svelte-ignore state_referenced_locally -->
<script lang="ts">
    import ConceptLinkUI from '#components/concepts/ConceptLinkUI.svelte';
    import CaretView, {
        type CaretBounds,
    } from '#components/editor/caret/CaretView.svelte';
    import { computeCaretDescriptionPosition } from '#components/editor/caretDescriptionPosition.ts';
    import {
        Category,
        type Command,
        type Edit,
        InsertSymbol,
        type ProjectRevision,
        handleKeyCommand,
        resetVisualColumnAfter,
    } from '#components/editor/commands/Commands.ts';
    import {
        feedbackContextFor,
        resolveFeedback,
    } from '#components/editor/commands/feedback.ts';
    import { getInternalClipboard } from '#components/editor/commands/InternalClipboard.ts';
    import {
        DragFeedbackNotification,
        type EditorNotifier,
        LargeDeletionNotification,
        PasteFeedbackNotification,
        TabNotification,
    } from '#components/editor/EditorNotification.ts';
    import EditorSearch from '#components/editor/EditorSearch.svelte';
    import Highlight from '#components/editor/highlights/Highlight.svelte';
    import {
        type HighlightSpec,
        Highlights,
        getCaretHighlights,
        getDragHighlights,
        getProjectHighlights,
        getRangeOutline,
        getSearchMatches,
        updateOutlines,
    } from '#components/editor/highlights/Highlights.ts';
    import {
        type Outline,
        OutlinePadding,
        type Rect,
    } from '#components/editor/highlights/outline.ts';
    import {
        caretFieldSelection,
        shouldEchoNatively,
    } from '#components/editor/input/mirrorSelection.ts';
    import isComposingKeyDown from '#components/editor/isComposingKeyDown.ts';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import getMenuNoteMarkup from '#components/editor/menu/menuNote.ts';
    import { wasHeld } from '#components/editor/menu/menuPointer.ts';
    import MenuTrigger from '#components/editor/menu/MenuTrigger.svelte';
    import OutputPreview from '#components/editor/OutputPreview.svelte';
    import { pasteText } from '#components/editor/Paste.ts';
    import {
        getBlockInsertionPoint,
        getBreakPosition,
        getCaretPositionAt,
        getEmptyList,
        getNodeAt,
        getTextInsertionPointsAt,
    } from '#components/editor/pointer/PointerUtilities.ts';
    import RemoteCaretOverlay from '#components/editor/RemoteCaretOverlay.svelte';
    import {
        isNodeHidden,
        isStrictlyHidden,
        nearestRenderedAncestor,
        nearestVisibleBoundary,
        renderedTokenIds,
    } from '#components/editor/util/foldedCaret.ts';
    import {
        defaultFolds,
        isFoldableNode,
    } from '#components/editor/util/folding.ts';
    import {
        type CaretTokenSummary,
        type EditorState,
        IdleKind,
        deriveSteppedEvaluation,
        getAnimatingNodes,
        getSoundingNodes,
        getAnnouncer,
        getConceptIndex,
        getConflicts,
        getDragged,
        getEditors,
        getEmphasizedConflict,
        getEvaluation,
        getExportRequest,
        getKeyboardEditIdle,
        getProjectCommandContext,
        getLinkedNode,
        getResetKeyboardIdle,
        getSelectedOutput,
        setCaret,
        setCaretTokenSummary,
        setDragTarget,
        setEditor,
        setEffectiveFolded,
        setFolded,
        setHighlights,
        setSetMenuAnchor,
        setSteppedEvaluation,
        setWindowing,
    } from '#components/project/Contexts.ts';
    import RootView from '#components/project/RootView.svelte';
    import TileMessage from '#components/project/TileMessage.svelte';
    import setKeyboardFocus from '#components/util/setKeyboardFocus.ts';
    import Button from '#components/widgets/Button.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import Note from '#components/widgets/Note.svelte';
    import { canHoverTips } from '#components/widgets/tipTriggers.ts';
    import Templates from '#concepts/Templates.ts';
    import type Conflict from '#conflicts/Conflict.ts';
    import {
        CharactersDB,
        DB,
        Settings,
        animationFactor,
        announcementVerbosity,
        blockDensity,
        blocks,
        insertTab,
        locales,
        musicVolume,
        showLines,
        sourceWriting,
        wrap,
    } from '#db/Database.ts';
    import NumberStepper from '#components/editor/tokens/NumberStepper.svelte';
    import { editorAxes } from '#components/editor/util/axes.ts';
    import eligibleWritingLayouts from '#edit/eligibleWritingLayouts.ts';
    import type { WritingLayout } from '#locale/Scripts.ts';
    import { MAX_PROJECT_BYTE_SIZE } from '#db/projects/ProjectsDatabase.svelte.ts';
    import { Projects } from '#db/projects/Projects.ts';
    import {
        type RemoteCaret,
        decodeRemoteCaret,
        encodeRemoteCaret,
    } from '#db/projects/caretEncoding.ts';
    import Project from '#db/projects/Project.ts';
    import Caret, {
        type CaretPosition,
        isCaretPosition,
        resolveCaretPosition,
        serializeCaretPosition,
    } from '#edit/caret/Caret.ts';
    import {
        isMoveDirection,
        canVacate,
        AssignmentPoint,
        InsertionPoint,
        dropNodeOnSource,
        getDropConflicts,
        getWhole,
        isValidDropTarget,
        kindAcceptsDrop,
        resolvePermittedDropTarget,
        resolveStructuralReplacementTarget,
        targetAnchorNode,
    } from '#edit/drag/Drag.ts';
    import Menu, { RevisionSet, liveMenuFollows } from '#edit/menu/Menu.ts';
    import {
        getEditsAt,
        getInsertionPosition,
    } from '#edit/menu/PossibleEdits.ts';
    import Append from '#edit/revision/Append.ts';
    import getActionsAt from '#edit/menu/PossibleActions.ts';
    import type Revision from '#edit/revision/Revision.ts';
    import type Locale from '#locale/Locale.ts';
    import { localeToString } from '#locale/Locale.ts';
    import { markLanguage } from '#locale/spokenLanguage.ts';
    import { getBestSupportedLocales } from '#locale/getBestSupportedLocales.ts';
    import { getLanguageLocalDescription } from '#locale/LocaleText.ts';
    import Locales from '#locale/Locales.ts';
    import DefaultLocale from '#locale/DefaultLocale.ts';
    import concretize from '#locale/concretize.ts';
    import { type LocaleTextAccessor } from '#locale/Locales.ts';
    import Block from '#nodes/Block.ts';
    import Evaluate from '#nodes/Evaluate.ts';
    import Expression from '#nodes/Expression.ts';
    import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
    import Node, { type FieldPosition, isFieldPosition } from '#nodes/Node.ts';
    import NumberLiteral from '#nodes/NumberLiteral.ts';
    import Program from '#nodes/Program.ts';
    import describeDiffAtCaret from '#edit/diff/describeDiff.ts';
    import describeEdit, {
        spokenMarkup,
        type EditCause,
    } from '#edit/describe/describeEdit.ts';
    import describeRestore, {
        changedSourceSpan,
        spokenRestores,
    } from '#edit/describe/describeRestore.ts';
    import { menuSelectionLabel } from '#components/editor/menu/menuItemLabel.ts';
    import type { SourceDiff } from '#edit/diff/sourceDiff.ts';
    import Source from '#nodes/Source.ts';
    import { Sym } from '#nodes/Sym.ts';
    import Token from '#nodes/Token.ts';
    import TypePlaceholder from '#nodes/TypePlaceholder.ts';
    import { DOCUMENTATION_SYMBOL, TYPE_SYMBOL } from '#parser/Symbols.ts';
    import type Evaluator from '#runtime/Evaluator.ts';
    import UnicodeString from '#unicode/UnicodeString.ts';
    import { debounced } from '#util/debounce.svelte.ts';
    import ExceptionValue from '#values/ExceptionValue.ts';
    import { must } from '#util/nullable.ts';
    import { onDestroy, onMount, tick, untrack } from 'svelte';
    import { type Writable, get, writable } from 'svelte/store';

    interface Props {
        /** The evaluator evaluating the source being edited. */
        evaluator: Evaluator;
        /** The project that contains the source being edited */
        project: Project;
        /** The source being edited */
        source: Source;
        /** The ID corresponding to which source this is in the project */
        sourceID?: string;
        /** True if this editor's output is selected by the container. */
        selected?: boolean;
        /** Whether to autofocus the editor */
        autofocus?: boolean;
        /** Whether the editor is editable */
        editable: boolean;
        /**
         * How the checkpoint being shown differs from the project's current
         * version, or undefined when the source being shown is the current one.
         * Only ProjectView passes it, and only while an older version is being
         * viewed, so an ordinary edit session never computes or reads it (#633).
         */
        diff?: SourceDiff | undefined;
        /** Called when an edit is attempted while the editor is read-only. May make
         *  the editor editable (e.g., by switching the project to edit mode) and
         *  return true to let the attempted edit proceed. Undefined when read-only
         *  is permanent (e.g., someone else's project). */
        requestEditable?: (() => boolean) | undefined;
        /** Show inline stepping values even when not editable (e.g. read-only
         *  code examples in docs that step through evaluation). */
        values?: boolean;
        /** Allow dragging nodes *out* of this editor even when it isn't editable,
         *  so read-only examples can be a drag source (e.g. ExampleUI). The
         *  editor remains a non-drop-target; only drag initiation is enabled. */
        dragSource?: boolean;
        /** Whether to offer the search-and-replace field (Cmd/Ctrl+F). Only the
         *  ProjectView editor enables this; embedded editors (e.g. ExampleUI) don't. */
        searchable?: boolean;
        /** The locale to use for rending code */
        locale: Locale | null;
        /** Whether this editor publishes the local caret to collaborators.
         *  PresenceTracker holds one caret per user, keyed by source index, so
         *  when a source is shown in two views exactly one may publish — the
         *  source's own tile, decided by id rather than by focus so it can't
         *  flicker as focus moves or fall silent when neither view has it. */
        publishPresence?: boolean;
        /** The bindable menu the ProjectView displaying this editor should show. */
        menu?: Menu | undefined;
        /** The bindable conflicts to show based caret and mouse position. */
        conflictsOfInterest?: Conflict[];
        /** An preview function that shows this editor */
        setOutputPreview?: () => void;
        /** Whether the project has 2+ sources. The output-preview toggle only
         *  makes sense when more than one source's output could be shown on the
         *  stage, but it must not depend on how many editors are open: with only
         *  this one expanded, it's the only way to reach this source's output
         *  without reopening another editor (#1302). */
        multipleSources?: boolean;
        /** A function for updating conflicts of interest. Undefined on a source's
         *  extra view: the map it writes is keyed by Source, so only the tile
         *  whose caret the annotations sidebar reads should report. */
        updateConflicts?:
            ((source: Source, conflicts: Conflict[]) => void) | undefined;
        /** Controller for this editor's footer notifications (large deletions, drag feedback, etc.) */
        notify?: EditorNotifier;
        /** Bindable snapshot of the current caret, for parents that need to observe it */
        caretSnapshot?: Caret | undefined;
    }

    let {
        evaluator,
        project,
        source,
        sourceID = '',
        selected = false,
        autofocus = true,
        editable,
        diff = undefined,
        requestEditable = undefined,
        values = false,
        dragSource = false,
        searchable = false,
        locale,
        publishPresence = true,
        menu = $bindable(undefined),
        conflictsOfInterest = $bindable([]),
        setOutputPreview,
        multipleSources = false,
        updateConflicts,
        notify,
        caretSnapshot = $bindable(undefined),
    }: Props = $props();

    // The locally-persisted caret for this source, resolved to a live position
    // (a stored node path becomes the node it points to). Undefined if none is
    // stored or it no longer resolves against the current source.
    function localCaret(): CaretPosition | undefined {
        const stored = Settings.getProjectCaret(
            project.getID(),
            project.getIndexOfSource(source),
        );
        return stored !== undefined
            ? resolveCaretPosition(source, stored)
            : undefined;
    }

    /** The locally-persisted selection anchor for this source, resolved against
     *  the current tree. Stored beside the caret rather than inside it, so an
     *  older build simply restores the caret's own node. */
    function localCaretAnchor(): Node | undefined {
        const stored = Settings.getProjectCaretAnchor(
            project.getID(),
            project.getIndexOfSource(source),
        );
        return stored === undefined
            ? undefined
            : source.root.resolvePath(stored);
    }

    /** Whether to persist this editor's caret and folds. An ephemeral example is minted
     *  with a new id on every mount, so remembering its view state would only accumulate. */
    function remembersView() {
        return editable && !Projects.isEphemeral(project.getID());
    }

    // A per-editor store that contains the current editor's cursor. We expose it as context to children.
    // We start at the saved caret position or 0. We also share it with parents through a bind.
    // For an editable editor, prefer the locally-persisted caret (updated on every
    // move, see the effect below) over the project document's per-edit caret, so a
    // refresh restores where the caret was actually left. Read-only editors (e.g.
    // embedded examples) don't persist, so they just use the document's caret.
    // Folded nodes (code folding). Owned by the Editor so the rendered code, the
    // CaretView/highlight logic, and the caret store's fold-aware normalization
    // below can all react to it. Declared before the caret store so its wrapper
    // can read it.
    // Persisted per project+source as node paths (like the caret); resolve the
    // stored paths against the current AST, dropping any that no longer resolve.
    function localFolded(): Node[] {
        const stored = Settings.getProjectFolds(
            project.getID(),
            project.getIndexOfSource(source),
        );
        // Never folded by hand: start with the long containers closed, so a
        // source with an imported song in it doesn't render every note before
        // anyone has asked to see them.
        if (stored === undefined) return defaultFolds(source.expression);
        return stored
            .map((path) => source.root.resolvePath(path))
            .filter((n): n is Node => n !== undefined);
    }

    /**
     * The long containers already accounted for, by path.
     *
     * A default fold applies to a container the *first time it appears* rather
     * than whenever one is long, because those are different rules and only
     * the first is wanted: re-folding on every edit would fight a creator who
     * opened one deliberately, and folding only on a fresh source would miss
     * everything a MIDI import brings in — which is the case the defaults
     * exist for.
     */
    let seenLong = new Set<string>(
        defaultFolds(source.expression).map((n) =>
            JSON.stringify(source.root.getPath(n)),
        ),
    );

    /** Long containers that weren't here last time, so they arrive folded. */
    function newlyLong(): Node[] {
        const arrived: Node[] = [];
        const keys = new Set<string>();
        for (const node of defaultFolds(source.expression)) {
            const key = JSON.stringify(source.root.getPath(node));
            keys.add(key);
            if (!seenLong.has(key)) arrived.push(node);
        }
        seenLong = keys;
        return arrived;
    }
    const folded = writable<Set<Node>>(new Set(editable ? localFolded() : []));
    setFolded(folded);

    // The set actually used for rendering and caret behavior: `folded` minus the
    // nodes temporarily force-expanded (debug step-in, search/highlight inside).
    // Populated by an effect below; the fold controls still read `folded`.
    const effectiveFolded = writable<Set<Node>>(get(folded));
    setEffectiveFolded(effectiveFolded);

    /** Fold every foldable node in the source (the "fold all" command). */
    function foldAll() {
        if (!editable) return;
        const all = new Set<Node>();
        for (const n of source.nodes())
            if (isFoldableNode(n, source.spaces)) all.add(n);
        folded.set(all);
    }
    /** Unfold everything (the "unfold all" command). */
    function unfoldAll() {
        folded.set(new Set());
    }

    // Whether the fold-all / unfold-all commands would do anything, so the
    // toolbar can disable them (and the shortcuts no-op) at the extremes. This
    // only drives a button's enabled state, so it's computed OFF the synchronous
    // keystroke/render path (settling a tick later is imperceptible) — the
    // per-edit node walk never adds to keystroke latency. isFoldableNode is
    // memoized, so the walk reuses the foldable views' computations.
    let canFoldAllValue = $state(false);
    $effect(() => {
        // Re-evaluate when the source or folded set changes.
        source;
        $folded;
        if (!editable) {
            canFoldAllValue = false;
            return;
        }
        const handle = setTimeout(() => {
            const f = get(folded);
            let result = false;
            for (const n of source.nodes())
                if (isFoldableNode(n, source.spaces) && !f.has(n)) {
                    result = true;
                    break;
                }
            canFoldAllValue = result;
        }, 0);
        return () => clearTimeout(handle);
    });
    let canUnfoldAllValue = $derived($folded.size > 0);

    const baseCaret = writable<Caret>(
        new Caret(
            source,
            (editable ? localCaret() : undefined) ??
                project.getCaretPosition(source) ??
                0,
            undefined,
            undefined,
            undefined,
            // The Caret constructor drops an anchor that isn't a sibling of the
            // position, so a stale pair restores as a plain node selection.
            (editable ? localCaretAnchor() : undefined) ??
                project.getCaretAnchor(source),
        ),
    );

    // Fold-aware caret normalization, the single chokepoint every caret change
    // flows through (commands, clicks, Escape, Home/End, edits, restore,
    // search, remote). It keeps the caret out of a fold's HIDDEN content while
    // leaving its visible header/docs fully placeable:
    //  - a numeric position strictly inside a hidden run snaps to the nearest
    //    visible boundary (a fold boundary like a colon's end, with a rendered
    //    neighbour, is NOT snapped — it stays placeable);
    //  - a node selection that is wholly folded out (e.g. Escape selecting a
    //    hidden node) snaps to the nearest rendered ancestor (the fold node);
    //  - a range's active end is normalized the same way.
    // Direction-aware skipping for arrows lives in skipFolded; this is the
    // direction-agnostic safety net for every other producer.
    function normalizeFolded(c: Caret): Caret {
        // No folds, or token views not yet available (pre-mount restore): leave
        // it; the re-normalize effect re-checks once tokens render.
        if (get(effectiveFolded).size === 0) return c;
        const rendered = renderedTokenIds(getTokenViews);
        if (rendered.size === 0) return c;
        // The rendered set reflects the LAST render. If none of this caret's
        // source tokens are in it, the DOM is for a different/stale source — an
        // edit just reparsed the tokens (all-new ids) before re-render, or an
        // eval re-render is mid-flight — so the id comparison is meaningless and
        // would flag every token as hidden, snapping the caret to a bogus
        // boundary (e.g. the source end after a backspace, which reads as
        // "everything after the fold was deleted"). Bail; the post-render
        // re-normalize effect re-checks once the DOM matches the source.
        const tokens = c.source.tokens;
        if (tokens.length > 0 && !tokens.some((t) => rendered.has(t.id)))
            return c;
        const pos = c.position;
        if (typeof pos === 'number') {
            if (!isStrictlyHidden(c.source, pos, rendered)) return c;
            const snapped = nearestVisibleBoundary(c.source, pos, rendered);
            return snapped === pos
                ? c
                : c.withPosition(snapped, c.entry, c.visualColumn);
        }
        if (pos instanceof Node) {
            // A selection whose other end has been folded out of view would
            // cover code the creator can't see, so it collapses to its focus.
            if (c.anchor !== undefined && isNodeHidden(c.anchor, rendered))
                return c.withoutRange();
            if (!isNodeHidden(pos, rendered)) return c;
            const ancestor = nearestRenderedAncestor(c.source, pos, rendered);
            return ancestor === undefined
                ? c
                : c.withPosition(ancestor, c.entry, c.visualColumn);
        }
        if (Array.isArray(pos)) {
            const [anchor, active] = pos;
            if (!isStrictlyHidden(c.source, active, rendered)) return c;
            const snapped = nearestVisibleBoundary(c.source, active, rendered);
            if (snapped === active) return c;
            return snapped === anchor
                ? c.withPosition(snapped, c.entry, c.visualColumn)
                : c.withPosition([anchor, snapped], c.entry, c.visualColumn);
        }
        return c;
    }

    const caret: Writable<Caret> = {
        subscribe: baseCaret.subscribe,
        set: (c) => baseCaret.set(normalizeFolded(c)),
        update: (fn) => baseCaret.update((c) => normalizeFolded(fn(c))),
    };

    export function setCaretPosition(position: CaretPosition) {
        // Programmatic placement is a discrete action — clear any defer flag
        // left set by a prior held-key flurry so the description block, the
        // editors-store publish, and the announcer all update on this caret
        // change instead of waiting for the 1s idle timeout.
        deferDisplayUpdate = false;
        pendingCaretCause = 'placed';
        caret.set($caret.withPosition(position));
    }

    /**
     * The chosen language's own strings, loaded on demand.
     *
     * A basis carries names only for the locales its project declares, so a
     * program that merely tags a language it doesn't declare has no basis name
     * in it: every creator-written name localizes and `Phrase` stays `Phrase`.
     * `Token.localized` reaches the counterpart definition through these, and
     * needs a whole `Locales` to do it. Undefined until it arrives, which just
     * means the project's own basis answers, as it always did.
     */
    let localeTexts = $state<Locales | undefined>(undefined);
    $effect(() => {
        const chosen = locale;
        if (chosen === null) {
            localeTexts = undefined;
            return;
        }
        const supported = getBestSupportedLocales([localeToString(chosen)])[0];
        if (supported === undefined) {
            localeTexts = undefined;
            return;
        }
        let stale = false;
        DB.Locales.loadLocale(supported, false).then((text) => {
            if (!stale)
                localeTexts =
                    text === undefined
                        ? undefined
                        : new Locales(concretize, [text], DefaultLocale);
        });
        return () => {
            stale = true;
        };
    });

    /* Which language this editor renders, appended to its label. A source can be
       shown in two views at once, and without this both carry the identical
       name — so they are distinguishable to a screen reader exactly when they
       show different languages, which is the point of showing two. */
    const viewingLabel = $derived(
        locale === null
            ? ''
            : ` ${$locales
                  .concretize((l) => l.ui.source.options.locale.viewing, {
                      language: getLanguageLocalDescription(locale),
                  })
                  .toText()}`,
    );

    // Share the caret store with children.
    setCaret(caret);

    // Publish the caret's token relationships ONCE per caret change (see
    // Contexts.CaretTokenSummary): every rendered TokenView subscribes to the
    // caret, and each previously re-ran the caret's token-resolution walks per
    // move — O(visible tokens × walks) per keystroke. With the summary, each
    // token's flags are identity checks.
    function summarizeCaret(c: Caret): CaretTokenSummary {
        const priorBoundary =
            c.tokenPrior !== undefined && c.atBeginningOfTokenSpace()
                ? c.tokenPrior
                : undefined;
        return {
            tokenAt: c.getTokenExcludingSpace(),
            priorBoundary,
            priorBoundaryActive:
                priorBoundary !== undefined &&
                c.tokenIncludingSpace !== undefined &&
                c.tokenAtHasPrecedingSpace(),
            addedIds:
                c.addition === undefined
                    ? undefined
                    : new Set(c.addition.nodes().map((n) => n.id)),
        };
    }
    const caretTokenSummary = writable(summarizeCaret($caret));
    setCaretTokenSummary(caretTokenSummary);
    $effect(() => {
        const c = $caret;
        untrack(() => caretTokenSummary.set(summarizeCaret(c)));
    });

    // When source changes, make sure the caret is pointing to the source.
    // Short-circuit when caret is already on this source: handleEdit already
    // sets the caret with the new source before reviseProject fires, so when
    // the new source prop catches up the caret is already aligned. Without
    // this guard caret.set() fires every keystroke and re-runs every caret
    // subscriber for nothing.
    $effect(() => {
        const cur = untrack(() => $caret);
        if (cur.source !== source) caret.set(cur.withSource(source));
    });

    // Expose caret value to parent via bindable prop.
    $effect(() => {
        caretSnapshot = $caret;
    });

    // Persist caret-only moves (clicks, arrow keys) to localStorage, debounced,
    // so a refresh restores where the caret was left. Edits already persist the
    // caret to the project document via handleEdit; this covers pure moves, which
    // otherwise never save. We keep this out of the project document on purpose:
    // routing a caret move through the reactive project would force a re-analysis
    // and concept-index rebuild on every pause (see ProjectView). Only editable
    // editors persist. Node selections are stored as their source path.
    const debouncedCaret = debounced(() => $caret, 1000);
    $effect(() => {
        const position = debouncedCaret.current.position;
        const anchor = debouncedCaret.current.anchor;
        untrack(() => {
            if (!remembersView()) return;
            Settings.setProjectCaret(
                project.getID(),
                project.getIndexOfSource(source),
                serializeCaretPosition(source, position),
            );
            Settings.setProjectCaretAnchor(
                project.getID(),
                project.getIndexOfSource(source),
                anchor !== undefined && source.has(anchor)
                    ? source.root.getPath(anchor)
                    : undefined,
            );
        });
    });

    /** Narrowing helper: distinguishes a text-mode selection range
     *  (`[number, number]`) from an AST Path (`{type, index}[]`).
     *  Array.isArray alone can't tell them apart because both are
     *  arrays. */
    function isRangeTuple(v: readonly unknown[]): v is [number, number] {
        return (
            v.length === 2 &&
            typeof v[0] === 'number' &&
            typeof v[1] === 'number'
        );
    }

    // Encoded snapshot of the LOCAL user's caret, kept current with
    // every caret change. We re-resolve this against the Y.Text after
    // a remote-origin update so the local caret follows the same
    // content (or AST node) it was anchored to — just like we do for
    // peer carets, but for ourselves. Stored in a plain `let` because
    // Svelte reactivity isn't needed: only the onChange listener
    // below reads it, and it does so on its own event tick.
    let localCaretEncoded: RemoteCaret = null;

    // Encode the local caret on every caret change AND publish it to
    // the PresenceTracker so collaborators see where we're editing.
    // The encoding (caretEncoding.encodeRemoteCaret) turns text
    // positions into Yjs RelativePositions anchored to content (not
    // integer indices), and node positions into AST Paths the
    // receiver resolves with nearest-ancestor fallback. No-op when
    // CRDT isn't active for this project — the encoder needs the
    // Y.Text.
    $effect(() => {
        const c = $caret;
        const crdt = Projects.getProjectCRDT(project.getID());
        if (crdt === undefined) return;
        const sourceIndex = project.getIndexOfSource(source);
        const yText = crdt.getYText(sourceIndex);
        const encoded = encodeRemoteCaret(yText, source, c.position, c.anchor);
        localCaretEncoded = encoded;
        // The encoding above is kept in both views — it re-anchors *our own*
        // caret when a peer edits — but only the publishing view tells peers.
        if (!publishPresence) return;
        const tracker = Projects.getPresenceTracker(project.getID());
        if (tracker !== undefined) tracker.updateCaret(sourceIndex, encoded);
    });

    // When a remote peer's edit lands, the local user's caret index
    // would normally stay put — but the content under it has shifted.
    // Subscribe to the CRDT's onChange and, on remote-origin updates,
    // decode our encoded snapshot against the now-updated Y.Text to
    // get the position that anchors to the same content. For
    // node-mode (Path), resolve through the latest source's root with
    // the nearest-ancestor fallback baked into decodeRemoteCaret.
    //
    // Origin filtering matters: local edits also fire onChange, and
    // re-applying the snapshot to ourselves would clobber the caret
    // position the user just typed into. We only re-resolve when the
    // change came from a peer.
    $effect(() => {
        const crdt = Projects.getProjectCRDT(project.getID());
        if (crdt === undefined) return;
        const sourceIndex = project.getIndexOfSource(source);
        if (sourceIndex < 0) return;
        return crdt.onChange((idx, _code, origin) => {
            if (idx !== sourceIndex) return;
            if (origin !== 'remote') return;
            if (localCaretEncoded === null) return;
            // The bridge in ProjectsDatabase.activateCRDT has
            // already replaced the source in history by the time we
            // run (its listener fires first). Read the post-bridge
            // source from history rather than from our `source`
            // closure — the closure source is the pre-merge one and
            // its AST won't contain the merged content.
            const latest = Projects.getHistory(project.getID())?.getCurrent();
            const latestSource = latest?.getSources()[sourceIndex];
            if (latestSource === undefined) return;
            const yText = crdt.getYText(idx);
            const decoded = decodeRemoteCaret(
                localCaretEncoded,
                yText,
                latestSource,
            );
            if (decoded === null) return;
            const current = untrack(() => $caret);
            if (typeof decoded === 'number') {
                caret.set(current.withPosition(decoded));
            } else if (Array.isArray(decoded)) {
                if (isRangeTuple(decoded)) {
                    caret.set(current.withPosition(decoded));
                } else {
                    // Path — resolve to a Node in the post-merge
                    // source. decodeRemoteCaret already did the
                    // nearest-ancestor walk so this path resolves.
                    const node = latestSource.root.resolvePath(decoded);
                    if (node !== undefined)
                        caret.set(current.withPosition(node));
                }
            }
        });
    });

    let restoredPosition: CaretPosition | undefined = $state(undefined);

    // A menu of potential transformations based on the caret position.
    const selection = getSelectedOutput();
    const evaluation = getEvaluation();

    /** Where a request to save a value goes; the project view owns the dialog. */
    const exportRequest = getExportRequest();

    /** The surrounding project's (or example's) command context, so evaluation-mode
     * commands dispatched from the editor reach the project's mode switcher rather
     * than falling back to evaluator-only behavior and desyncing the UI mode. */
    const projectCommandContext = getProjectCommandContext();

    /** Whether the editor should behave like a debugger right now (step-node scrolling,
     * value hovers): debug mode inside a ProjectView, otherwise simply paused. */
    function inStepMode(): boolean {
        const ev = evaluation !== undefined ? get(evaluation) : undefined;
        if (ev?.mode !== undefined) return ev.mode === 'debug';
        return !evaluator.isPlaying();
    }
    // Forward a play-rate-decoupled copy of the evaluation context for this
    // editor's NodeViews (see Contexts.deriveSteppedEvaluation): while PLAYING,
    // broadcasts arrive ~60 Hz and every rendered NodeView's inline-value derived
    // would re-run per frame for nothing (values only display while paused).
    const steppedEvaluation =
        evaluation !== undefined
            ? deriveSteppedEvaluation(evaluation)
            : undefined;
    if (steppedEvaluation !== undefined)
        setSteppedEvaluation(steppedEvaluation);
    const animatingNodes = getAnimatingNodes();
    const soundingNodes = getSoundingNodes();
    const nodeConflicts = getConflicts();
    const keyboardEditIdle = getKeyboardEditIdle();
    const resetKeyboardIdle = getResetKeyboardIdle();
    const editors = getEditors();
    const emphasizedConflict = getEmphasizedConflict();
    const linkedNode = getLinkedNode();

    /** Get the concept index context */
    const indexContext = getConceptIndex();

    /** The DOM node representing the text field for typing. */
    let input: HTMLTextAreaElement | null = $state(null);

    /** The DOM node representing the editor */
    let editor: HTMLElement | null = $state(null);

    /** Which layouts this source's own glyphs allow. Latin-only code can only be
     *  read horizontally whatever the creator has chosen for the interface. */
    let eligibleLayouts = $derived(eligibleWritingLayouts(source));

    /** The layout this editor is actually laid out in: what the creator chose
     *  for this source, when the source is still eligible for it.
     *
     *  Re-checked against eligibility on every edit rather than only at load,
     *  because typing a Latin name into a Japanese program takes vertical off
     *  the table — and an editor left vertical with Latin in it is exactly the
     *  state this whole mechanism exists to prevent. Deliberately NOT the global
     *  `writingMode`: that is how the creator reads the interface, and code is
     *  not the interface (#1203). */
    let writingLayout: WritingLayout = $derived.by(() => {
        // Read through the store, not Settings.getSourceWriting, so choosing in
        // the toolbar re-lays-out this editor immediately.
        const chosen =
            $sourceWriting[project.getID()]?.[project.getIndexOfSource(source)];
        return chosen !== undefined && eligibleLayouts.includes(chosen)
            ? chosen
            : 'horizontal-tb';
    });

    /** How this editor's writing mode maps physical geometry onto the inline and
     *  block axes. Built fresh per use rather than derived, because it measures
     *  the editor's box, and a value cached across a scroll or resize would place
     *  the caret and hit-test clicks against a stale frame. */
    function getAxes() {
        return editorAxes(editor, writingLayout, $locales.getDirection());
    }

    /** The width and height of the editor viewport */
    let editorWidth = $state(0);
    let editorHeight = $state(0);

    /** A cache of the .token-view HTMLElements */
    let tokenViews: HTMLElement[] | undefined = $state(undefined);

    /**
     * An expensive operation to get all the token views for various operations.
     * We try to do it only once per update.
     */
    function getTokenViews(): HTMLElement[] {
        if (editor === null) tokenViews = [];
        else if (tokenViews !== undefined) return tokenViews;
        else
            tokenViews = Array.from(
                editor.querySelectorAll<HTMLElement>('.token-view'),
            );
        return tokenViews;
    }

    $effect(() => {
        // Refresh the cache when the source OR the fold state changes: folding
        // removes/re-adds rendered tokens, and a stale cache leaves the caret
        // geometry (vertical movement, pointer hit-testing) measuring detached
        // token elements from a node's now-hidden body. Also refresh on the
        // play↔pause transition: pausing shows value views and can re-render
        // token elements, so the cached set must reflect the paused DOM. And
        // refresh when the virtualization window changes: scrolling mounts and
        // unmounts token views without touching any of the above, so pointer
        // hit-testing and rendered-token sets would otherwise reflect a stale window.
        $effectiveFolded;
        $evaluation?.playing;
        // The project mode also determines whether value views render (debug mode only),
        // so a mode switch re-renders tokens just like a play/pause flip.
        $evaluation?.mode;
        $windowRevision;
        if (source) tokenViews = undefined;
    });

    /** True if something in the editor is focused. */
    let focused: boolean = $state(false);

    /** Timer that auto-dismisses the "how to insert a tab" notice shown when Tab
     *  is pressed and the tab-inserts-tab setting is off. */
    let tabNoticeTimeout: ReturnType<typeof setTimeout> | undefined = undefined;

    /** True if the editor was focused before the menu was shown, so we can know whether to restore it after hiding menu. */
    let wasFocusedBeforeMenu = $state(false);

    // A store of highlighted nodes, used by node views to highlight themselves.
    // We store centrally since the logic that determines what's highlighted is in the Editor.
    const highlights = writable<Highlights>(new Highlights());
    setHighlights(highlights);

    // A store of what node is hovered over, excluding tokens, used in drag and drop.
    const hovered = writable<Node | undefined>(undefined);

    // A store of what node is hovered over, including tokens.
    const hoveredAny = writable<Node | undefined>(undefined);

    // A store of the current structural insertion point in a drag — used internally for drop feedback
    // and the release decision. It's set whenever the dragged node *fits* a list/field, even if the drop
    // would be blocked by a conflict.
    const insertion = writable<InsertionPoint | AssignmentPoint | undefined>(
        undefined,
    );

    // The drag target exposed to descendant views to render the drop indicator. Unlike `insertion`, it's
    // only set when the drop is actually PERMITTED, so a blocked target (e.g. a type-mismatched input)
    // doesn't show a misleading insertion indicator. Kept in sync below.
    const visibleDragTarget = writable<
        InsertionPoint | AssignmentPoint | undefined
    >(undefined);
    setDragTarget(visibleDragTarget);

    let zoom = $state(0);

    function setZoom(z: number) {
        zoom = z;
    }

    // A store of the handle edit function
    const editContext = writable<EditorState>({
        edit: handleEdit,
        sourceID: sourceID,
        caret: $caret,
        displayedCaret: $caret,
        blocks: $blocks,
        project,
        focused: false,
        toggleMenu,
        grabFocus,
        setCaretPosition,
        appendSlot,
        revealNode,
        refreshHighlights,
        foldAll,
        unfoldAll,
        canFoldAll: () => canFoldAllValue,
        canUnfoldAll: () => canUnfoldAllValue,
        zoom,
        writingLayout,
        setZoom,
    });
    setEditor(editContext);

    // Bridge to a virtualized statement list (WindowedStatements), which mounts
    // deep below and registers itself here. `windowScrollToNode` is set while a
    // list is windowed; `windowRevision` bumps whenever its visible set changes so
    // the outline / search-outline / node-view-cache effects below re-run and
    // (re)measure highlights for statements that just scrolled into view.
    const windowScrollToNode = writable<
        ((node: Node) => Promise<boolean>) | undefined
    >(undefined);
    const windowRevision = writable(0);
    setWindowing({
        scrollToNode: windowScrollToNode,
        revision: windowRevision,
    });

    /** If a statement list is windowed and `node` is currently off-window (no
     *  element), scroll it in and wait for it to render. Resolves true once it's
     *  in the DOM. A no-op returning false when nothing is windowed — callers then
     *  keep today's behavior. Every "scroll to / highlight a node" path awaits this
     *  before resolving the node's element. */
    async function ensureNodeRendered(node: Node): Promise<boolean> {
        const scroll = get(windowScrollToNode);
        if (!scroll) return false;
        const ok = await scroll(node);
        // The node (and its neighbors) just (un)rendered; drop the node→element
        // cache now so the caller's immediate re-resolve doesn't read a stale null
        // (the reactive cache-reset on $windowRevision may not have run yet).
        if (ok) nodeViewCache = new Map();
        return ok;
    }

    /** Scroll `node` into view and center it, scrolling a virtualized (off-window)
     *  statement in first if needed. Exposed so the Annotations sidebar can reveal a
     *  conflict on click directly — a node selection doesn't auto-scroll and the
     *  emphasis store is written by several sources, so relying on it was flaky. */
    export async function revealNode(node: Node) {
        if (!source.has(node)) return;
        let view = getNodeView(node);
        if (view === undefined && (await ensureNodeRendered(node)))
            view = getNodeView(node);
        if (view) ensureElementIsVisible(view);
    }

    // True if the last keyboard input was not handled by a command.
    let lastKeyDownIgnored = $state(false);
    let keyIgnoredReason = $state<undefined | LocaleTextAccessor>(undefined);

    // True if the caret was recently set with a pointer.
    let caretSetByPointer = $state(false);

    /** About how big the ▲▼ are, for putting them above a number and keeping
     *  them inside the editor: two buttons of 1.25 targets by one target, and
     *  a border. */
    const StepperHeight = 28;
    const StepperWidth = 64;

    // Caret location comes from the caret
    let caretLocation: CaretBounds | undefined = $state(undefined);

    // The caret-description div, used to measure its rendered size so we
    // can pick a non-clipped position around the selected block.
    let descriptionElement: HTMLDivElement | undefined = $state(undefined);
    // Computed editor-relative position for the caret-description in blocks
    // mode. Falls back to the simple caretLocation-based placement when
    // unavailable.
    let descriptionPos: { left: number; top: number } | undefined =
        $state(undefined);

    /** In blocks mode, position the caret-description so it doesn't get
     *  clipped by the editor's actual visible viewport. See
     *  computeCaretDescriptionPosition for placement details. */
    $effect(() => {
        const pos = displayedCaret.position;
        // Reading these keeps the effect reactive to layout-affecting changes.
        void $blocks;
        void caretLocation;
        const blockEl = pos instanceof Node ? getNodeView(pos) : undefined;
        if (!descriptionElement || !$blocks || !blockEl || editor === null) {
            descriptionPos = undefined;
            return;
        }
        descriptionPos = computeCaretDescriptionPosition({
            editor,
            descriptionElement,
            blockElement: blockEl,
        });
    });

    /** The selected number's ▲▼, in blocks mode, where editing is allowed. */
    let steppable = $derived(
        $blocks && editable ? $caret.getSteppableNumber() : undefined,
    );
    let stepperPosition: { left: number; top: number } | undefined =
        $state(undefined);
    $effect(() => {
        const number = steppable;
        // Reading these keeps the effect reactive to layout-affecting changes.
        void caretLocation;
        void editorWidth;
        void zoom;
        const description = descriptionPos;
        if (number === undefined) {
            stepperPosition = undefined;
            return;
        }
        // After render, since stepping mints a new number with a new view. Its
        // last place is kept until then, so a held button isn't pulled away.
        tick().then(() => {
            const view = getNodeView(number.number);
            // Folded or scrolled out of the window: nothing to sit beside.
            if (view === undefined || editor === null) {
                stepperPosition = undefined;
                return;
            }
            const rect = view.getBoundingClientRect();
            const bounds = editor.getBoundingClientRect();
            // The description takes one side of the number; this takes the other.
            const below =
                description === undefined ||
                description.top < rect.top - bounds.top;
            // Kept whole inside the editor, which clips what leaves it.
            const within = (value: number, size: number, room: number) =>
                Math.max(0, Math.min(value, room - size));
            stepperPosition = {
                left:
                    within(
                        rect.left +
                            rect.width / 2 -
                            bounds.left -
                            StepperWidth / 2,
                        StepperWidth,
                        bounds.width,
                    ) +
                    StepperWidth / 2,
                top: within(
                    (below ? rect.bottom : rect.top - StepperHeight) -
                        bounds.top,
                    StepperHeight,
                    bounds.height,
                ),
            };
        });
    });

    function stepNumber(direction: -1 | 1, focusAfter: boolean) {
        const edit = $caret.adjustLiteral(undefined, direction);
        if (edit !== undefined) handleEdit(edit, IdleKind.Typing, focusAfter);
        // A number with no next one (not a number at all) says so.
        else setIgnored((l) => l.ui.source.cursor.ignored.noMove);
    }

    // The store the contains the current node being dragged.
    let dragged = getDragged();

    // The point at which a drag started.
    let dragPoint: { x: number; y: number } | undefined = $state(undefined);

    // Touch input uses a long-press to enter drag mode (the iOS reorder
    // convention) so a typical scroll swipe still scrolls. Mouse/trackpad
    // input keeps the existing 10px-threshold drag start.
    let dragLongPressTimer: NodeJS.Timeout | undefined;
    /** ms a touch must be held still before a drag commits */
    const DRAG_LONG_PRESS_MS = 250;
    /** px a touch can drift during the hold before the long-press is
     *  cancelled (i.e. the user is scrolling, not pressing-and-holding) */
    const DRAG_LONG_PRESS_CANCEL_PX = 5;

    function clearDragLongPress() {
        if (dragLongPressTimer !== undefined) {
            clearTimeout(dragLongPressTimer);
            dragLongPressTimer = undefined;
        }
    }

    // Text mode's counterpart to the drag long-press above: a touch drag scrolls
    // by default, and only selects a range once the finger has dwelled. Without
    // this, the first 10px of any swipe selected text instead of scrolling. The
    // two gestures never compete — range selection is text mode only, node drag
    // is blocks mode only — so this dwell can be the longer one a touch OS uses
    // for selecting text.
    let selectLongPressTimer: NodeJS.Timeout | undefined;
    /** Whether a touch has dwelled long enough to be selecting rather than
     *  scrolling. */
    let touchSelecting = $state(false);
    /** ms a touch must be held still before it selects instead of scrolling */
    const SELECT_LONG_PRESS_MS = 500;

    function clearSelectLongPress() {
        if (selectLongPressTimer !== undefined) {
            clearTimeout(selectLongPressTimer);
            selectLongPressTimer = undefined;
        }
        touchSelecting = false;
    }

    // Once a dwell has decided this gesture is a selection or a drag, the browser
    // must stop panning — and changing `touch-action` mid-gesture doesn't do that,
    // because the engine latched its decision when the touch began. Cancelling
    // touchmove does, which is why this listener has to be non-passive and can't
    // be an `ontouchmove` attribute (Svelte adds those as passive).
    $effect(() => {
        const element = editor;
        if (element === null) return;
        function suppressPan(event: TouchEvent) {
            if (touchSelecting || $dragged !== undefined)
                event.preventDefault();
        }
        element.addEventListener('touchmove', suppressPan, { passive: false });
        return () => element.removeEventListener('touchmove', suppressPan);
    });

    // The caret position resolved at pointer-down, used as the anchor for drag-to-select.
    let dragStartPosition: CaretPosition | undefined = $state(undefined);

    // The possible candidate for dragging
    let dragCandidate: Node[] | undefined = $state(undefined);

    /** A drag cancelled from outside this editor (Escape, a release over
     *  another tile) clears the shared store; drop the candidate too, or the
     *  next pointer movement would pick the node back up. */
    $effect(() => {
        if ($dragged === undefined)
            untrack(() => {
                dragCandidate = undefined;
                dragPoint = undefined;
            });
    });

    // Token rects captured at drag-start (see handlePointerMove), so text-mode
    // insertion resolution measures against a layout the insertion marker can't
    // perturb. Non-reactive: only read synchronously in the pointer-move handler.
    let dragTokenRects: Map<HTMLElement, DOMRect> | null = null;
    // Drop the frozen rects whenever a drag ends, so the next gesture recaptures.
    $effect(() => {
        if ($dragged === undefined) dragTokenRects = null;
    });

    // The raw element under the pointer on the last processed hover, so a plain
    // hover that stays within the same element skips its hit-tests and store
    // writes (the per-pointermove forced-reflow cost). Reset on pointer leave so
    // re-entry re-resolves.
    let lastHoverElement: Element | null = null;

    // The identity of the drop target the drag-feedback notification was last computed for, so we
    // only re-simulate the drop (and re-render the explanation) when the pointer moves to a new target.
    let lastDragTargetKey: string | undefined = undefined;
    // The drop simulation runs only after the pointer RESTS on a target this long,
    // and each target's verdict is cached for the drag — the simulation is a
    // full-project conflict analysis, far too slow to run per crossed target.
    const DRAG_FEEDBACK_REST_MS = 200;
    let dragFeedbackTimer: ReturnType<typeof setTimeout> | undefined =
        undefined;
    let dragConflictCache = new Map<
        string,
        { conflicts: Conflict[]; project: Project }
    >();

    // Memo for resolveReplacementTarget keyed on (raw node under pointer, dragged node), so the
    // ancestor walk and its drop simulations run only when the raw node under the pointer changes,
    // not on every pointer move while parked over a node. Reset on drag end.
    let lastResolvedTarget:
        { underId: number; draggedId: number; resolved: Node } | undefined =
        undefined;

    // Whether dropping on the current under-pointer target is permitted (no blocking conflict). Computed
    // once per target by updateDragFeedback and read by the highlight pass to gate the 'match' highlight.
    let currentTargetPermitted = $state(true);

    // Whether the current pointer location is a valid drop (a structural candidate that's also permitted).
    // Drives the cursor: a drag over anything else shows `no-drop`. False unless actively over a good target.
    let validDropTarget = $state(false);

    // Expose the insertion point to descendant views' drop indicators only when the drop is permitted, so
    // a blocked target never shows a misleading indicator. The structural `insertion` still drives feedback
    // and the (permission-checked) release.
    $effect(() => {
        visibleDragTarget.set(validDropTarget ? $insertion : undefined);
    });

    // Tracks consecutive clicks on the same token so that double, triple,
    // quadruple, … clicks select that token and then climb to its ancestors. We
    // track this ourselves rather than relying on the pointer event's click
    // count (event.detail isn't populated consistently across browsers). "Same
    // location" is measured by the token the click's source index falls in (its
    // text plus leading whitespace), NOT by pixel position or elementFromPoint:
    // placing a caret re-renders the token and shifts the layout, which makes
    // the resolved index oscillate between the token's text and its preceding
    // space — but both of those fall in the same token, so this is stable.
    // clickDepth is how far we've climbed (0 = a plain position caret, 1 = the
    // token itself, 2 = its parent, …).
    let lastClickToken: Node | undefined = undefined;
    let lastClickTime = 0;
    let clickDepth = 0;
    /** ms within which a click on the same token continues a multi-click */
    const MULTI_CLICK_MS = 500;

    // Whenever the caret changes, update it's announcements.
    const announce = getAnnouncer();

    // True right after an ignored keystroke, so the caret shakes regardless of
    // whether the program is playing or stopped.
    let shakeCaret = $derived(lastKeyDownIgnored);

    /** A list's "+" appends an empty slot and selects it rather than opening
     *  a menu that starts with outputs (#1484); typing then fills the slot,
     *  and the slot's own menu offers more of what the list already holds. */
    function appendSlot(list: FieldPosition) {
        const values = list.parent.getField(list.field);
        if (!Array.isArray(values)) return;
        const revision = new Append(
            context,
            getInsertionPosition(
                context,
                list.parent,
                list.field,
                values,
                values.length,
            ),
            list.parent,
            values,
            values.length,
            ExpressionPlaceholder.make(),
        );
        const edit = revision.getEdit($locales);
        if (edit === undefined) return;
        // Focus is on the "+", outside this editor, when the caret moves; the
        // cause is what lets the move be spoken, as it is for a menu choice.
        pendingCaretCause = 'menu';
        handleEdit(edit, IdleKind.Typed, true, { kind: 'menu', revision });
    }

    function setMenuAnchor(
        anchor: CaretPosition | FieldPosition,
        also: FieldPosition[] = [],
    ) {
        if (
            anchor !== undefined &&
            (menu === undefined || $caret.position !== anchor)
        ) {
            if (isCaretPosition(anchor)) caret.set($caret.withPosition(anchor));
            showMenu(anchor, false, also);
        } else hideMenu();
    }

    // A store of the currently requested node for which to show a menu.
    const menuAnchor =
        writable<
            (
                position: CaretPosition | FieldPosition,
                also?: FieldPosition[],
            ) => void
        >(setMenuAnchor);
    setSetMenuAnchor(menuAnchor);

    // Focus the editor on mount, if autofocus is on.
    onMount(() =>
        autofocus ? grabFocus('Auto-focusing editor on mount.') : undefined,
    );

    onDestroy(() => clearTimeout(tabNoticeTimeout));

    /* Leave the editors store when this editor goes away. Without this a closed
       view — or a deleted source — leaves an EditorState behind holding a stale
       project and caret, live closures over a destroyed component, and possibly
       `focused: true`, which is what `focusedEditorState` reads. */
    onDestroy(() => {
        if (editors === undefined) return;
        const current = get(editors);
        if (current.delete(sourceID)) editors.set(current);
    });

    /** Called when the program evaluates another step. */
    async function evalUpdate() {
        // Not debugging? No need to update the eval editor info.
        if (!inStepMode()) return;

        // If the program contains this node, scroll it's first token into view.
        const stepNode = evaluator.getStepNode();
        if (stepNode && source.has(stepNode)) {
            // Wait for everything to render...
            await tick();
            // Resolve the step node's element, or the nearest rendered ancestor if
            // the step node itself has no visible element (e.g. an End token).
            const resolve = (): { el: Element | null; exact: boolean } => {
                let n: Node | undefined = stepNode;
                while (n !== undefined) {
                    const el = document.querySelector(`[data-id="${n.id}"]`);
                    if (el !== null) return { el, exact: n === stepNode };
                    n = source.root.getParent(n);
                }
                return { el: null, exact: false };
            };
            let { el, exact } = resolve();

            // While ACTIVELY stepping, follow the step node even when it's scrolled
            // off-window (statement virtualization): scroll it in and center it.
            // Not on an edit-triggered re-evaluation — centering there would yank a
            // scrolled-down editor to the top; keep 'nearest' (a no-op if visible).
            let followed = false;
            if (!exact && evaluator.isStepping()) {
                followed = await ensureNodeRendered(stepNode);
                if (followed) el = resolve().el;
            }
            if (el !== null) ensureElementIsVisible(el, !followed);
        }
    }

    function resetIgnored(resetReason: boolean) {
        lastKeyDownIgnored = false;
        if (resetReason) keyIgnoredReason = undefined;
    }

    /** Why the caret is about to move, when something other than a keystroke
     *  in this editor moves it: a press, a drag-select, a menu choice, a search
     *  match, a drop, a history restore, or placement from elsewhere in the
     *  project view. Set right before `caret.set` and consumed by `speakCaret`,
     *  which is what lets the caret be spoken while focus is on the menu, the
     *  search field, a toolbar button, or the palette — the cases a gate on
     *  the hidden textarea having focus left silent. A plain variable read
     *  under `untrack`: it is a message to the next flush, not state. */
    type CaretCause =
        | 'pointer'
        | 'pointer-select'
        | 'menu'
        | 'search'
        | 'drop'
        | 'restore'
        | 'placed';
    let pendingCaretCause: CaretCause | undefined = undefined;

    /** The one rule for whether this editor speaks a caret change: focus is
     *  somewhere inside it, or an action of its own moved the caret. A blocks
     *  checkbox speaks its own `aria-checked` when it takes focus, so the caret
     *  stays quiet there rather than saying the same thing twice. */
    function ownsAnnouncement(): boolean {
        if (pendingCaretCause !== undefined) return true;
        const active = document.activeElement;
        return (
            active instanceof HTMLElement &&
            editor !== null &&
            editor.contains(active) &&
            !active.classList.contains('token-editor')
        );
    }

    /** Say where the caret is, if this editor should (see ownsAnnouncement).
     *  Not while a pointer gesture is in progress: every pointermove of a
     *  drag-select sets the caret, so the release says where it settled, once.
     *  The caret kind is immediate and coalesced, so a click on the spot that
     *  was just described is correctly silent — nothing changed.
     *
     *  WCAG 2.1 SC 4.1.3: status messages are conveyed via the live region in
     *  Announcer.svelte. Character echo is NOT announced here: typed characters
     *  are echoed natively by the platform from the mirrored textarea (#1248),
     *  which is immediate and chime-free in a way no live region setting is. */
    function speakCaret() {
        if (!$announce) return;
        if ($dragged !== undefined || dragStartPosition !== undefined) return;
        if (!ownsAnnouncement()) return;
        const cause = pendingCaretCause;
        pendingCaretCause = undefined;
        // An undo or redo is said with the caret, as one sentence on the
        // immediate channel. Announced apart, on the paced one, it lost to the
        // screen reader's own echo of the character leaving the mirrored field.
        const restored = cause === 'restore' ? describeOwnRestore() : undefined;
        $announce(
            // An undo is a discrete answer to a press, so it is never dropped
            // as a repeat the way an unchanged caret position is.
            restored === undefined ? 'caret' : 'restore',
            // The description is the reader's language; a tagged literal's
            // words inside it carry their own (#111).
            $locales.getLanguages()[0],
            // The diff clause is appended to the position description rather
            // than announced on its own, because a bare "removed since" never
            // changes and a live region that doesn't change is heard once and
            // then sounds broken. The position description varies, so the
            // whole message does.
            [
                restored,
                // After a restore the caret's addition belongs to the version
                // that was left, so it is not what the caret is on.
                (cause === 'restore'
                    ? $caret.withoutAddition()
                    : $caret
                ).getDescription(
                    caretExpressionType,
                    conflictsOfInterest,
                    context,
                    $announcementVerbosity,
                ),
                describeDiffAtCaret($caret, diff, $locales),
            ]
                .filter((part) => part !== undefined)
                .join(', '),
        );
    }

    /** What the last undo or redo did, when this editor shows the source it
     *  changed and hasn't said so yet. Marks the version as spoken so the
     *  project view's fallback stays quiet. */
    function describeOwnRestore(): string | undefined {
        const restore = Projects.getHistory(project.getID())?.getLastRestore();
        if (restore === undefined || spokenRestores.has(project))
            return undefined;
        const changed = changedSourceSpan(restore.from, project)?.source;
        if (changed !== undefined && project.getSources()[changed] !== source)
            return undefined;
        spokenRestores.add(project);
        return describeRestore(
            restore.from,
            project,
            restore.direction,
            $locales,
        );
    }

    /** What to say for the few echoes that still go through the live region —
     *  tab insertion and single-character node deletions; main-flow typing is
     *  echoed natively by the mirrored textarea (#1248). Whitespace has to be
     *  named: the region says nothing at all for a space, tab, or newline, so
     *  those would sound identical to a key that did nothing. */
    function echoTextFor(key: string): string {
        if (key === ' ')
            return $locales.getPrimaryPlainText(
                (l) => l.ui.source.cursor.echo.space,
            );
        if (key === '\n' || key === '\r')
            return $locales.getPrimaryPlainText(
                (l) => l.ui.source.cursor.echo.newline,
            );
        if (key === '\t')
            return $locales.getPrimaryPlainText(
                (l) => l.ui.source.cursor.echo.tab,
            );
        return key;
    }

    /** An echo whose character, unlike the name of a space or break, is the
     *  literal's own, and so is read in the literal's language (#111). */
    function spokenEchoFor(key: string): string {
        const echo = echoTextFor(key);
        return echo === key ? markLanguage(echo, $caret.getLanguage()) : echo;
    }

    /** Announce what a command just did, when the command declares feedback.
     *  Commands whose result is an edit or a caret move say `'caret'` and are
     *  covered by the caret announcement instead. */
    /** Say what a command did, when it declares a confirmation. Returns whether
     *  it spoke, so handleEdit can stay quiet about an edit the command has
     *  already described (cut says "cut x"; "deleted x" after it would repeat). */
    function announceCommand(command: Command | undefined): boolean {
        if (command === undefined || $announce === undefined) return false;
        const feedback = resolveFeedback(
            command.feedback,
            feedbackContextFor(
                {
                    locales: $locales,
                    zoom,
                    blocks: $blocks,
                    getMode: projectCommandContext?.context.getMode,
                    evaluator: $evaluation?.evaluator,
                },
                getInternalClipboard() ?? undefined,
            ),
        );
        if (feedback)
            $announce(feedback.kind, $locales.getLanguages()[0], feedback.text);
        return feedback !== undefined;
    }

    /** What handleEdit should say about a command's edit: nothing more when the
     *  command announced itself, nothing special when it types or moves the
     *  caret (the echo, the deletion announcement, and the caret cover those),
     *  and otherwise what the code changed. */
    function causeOf(
        command: Command | undefined,
        announced: boolean,
    ): EditCause | 'announced' | undefined {
        if (command === undefined) return undefined;
        if (announced) return 'announced';
        if (command.typing === true || command.category === Category.Cursor)
            return undefined;
        const direction = command.id.replace(/^move-/, '');
        if (direction !== command.id && isMoveDirection(direction))
            return { kind: 'move', direction };
        return { kind: 'command', id: command.id };
    }

    function setIgnored(reason: LocaleTextAccessor | undefined) {
        lastKeyDownIgnored = true;
        keyIgnoredReason = reason;
        // Announce the rejection so screen-reader users hear why the edit was
        // ignored (read only, no delete, etc.) — the visual message alone isn't
        // in a live region.
        if (reason && $announce)
            $announce(
                'ignored',
                $locales.getLanguages()[0],
                $locales.getPrimaryPlainText(reason),
            );
        // Flip back to unignored after the animation so we can give more feedback.
        setTimeout(() => resetIgnored(false), $animationFactor * 250);
    }

    /**
     * Given a node, find its rendered counterpart. This is expensive, so we do some caching.
     * null represents that the node could not be found when we first checked.
     */
    let nodeViewCache = new Map<Node, HTMLElement | null>();
    $effect(() => {
        // Reset on real DOM-shape changes only: source replacement (new AST
        // means new ids and rendered elements), blocks mode toggle, or a
        // stepping advance that swaps in value-rendered elements. We deliberately
        // do NOT depend on $evaluation directly, which fires every animation
        // frame during play and would otherwise blow this cache away 60 Hz.
        $blocks;
        source;
        // Tracking the projectStepNode derived rather than $evaluation: its value
        // stays undefined during play and only changes when stepping advances.
        projectStepNode;
        // A statement virtualization (windowing) window change (un)mounts nodes
        // without any of the above changing, so a node cached as `null` (off-window)
        // would stay stale after it scrolls in. Drop the cache on window change too.
        $windowRevision;
        nodeViewCache = new Map();
    });
    function getNodeView(node: Node): HTMLElement | undefined {
        if (editor === null) return undefined;
        const cache = nodeViewCache.get(node);
        // A view can remount without the source changing (a reference's
        // reaction pop wraps it anew), so a detached one is looked up again.
        if (cache === null) return undefined;
        if (cache !== undefined && cache.isConnected) return cache;
        // See if there's a node or value view that corresponds to this node.
        const view =
            document.getElementById(`node-${node.id}`) ??
            document.getElementById(`value-${evaluator.getCurrentValue()?.id}`);
        if (view instanceof HTMLElement) {
            nodeViewCache.set(node, view);
            return view;
        } else {
            nodeViewCache.set(node, null);
            return undefined;
        }
    }

    function ensureElementIsVisible(element: Element, nearest = false) {
        // Scroll to the element. Note that we don't set "smooth" here because it break's Chrome's ability to horizontally scroll.
        element.scrollIntoView({
            block: nearest ? 'nearest' : 'center',
            inline: nearest ? 'nearest' : 'center',
        });
    }

    function handleRelease() {
        // Drop only if the editor is editable (drag-and-drop is disabled when viewing a read-only
        // checkpoint) and a PERMITTED target resolves: the release target itself, or (when only the
        // most-specific node rejects it, e.g. a call's function name) a near enclosing node. This is
        // the ONE authoritative conflict simulation of the drag — highlights and mid-drag feedback
        // are structural/optimistic (simulating per crossed candidate froze large sources) — so a
        // highlighted-but-blocked target refuses here, with the rest-feedback explaining why.
        const releaseTarget = $hovered ?? $insertion;
        const permittedTarget =
            editable && $dragged && releaseTarget !== undefined
                ? resolvePermittedDropTarget(
                      project,
                      source,
                      $dragged,
                      releaseTarget,
                  )
                : undefined;
        if (permittedTarget !== undefined) {
            // drop() reads the target from the stores, so record an elevation.
            if (
                permittedTarget !== releaseTarget &&
                permittedTarget instanceof Node
            )
                hovered.set(permittedTarget);
            drop();
            // Clear any drag feedback now that the drop landed.
            notify?.clear(DragFeedbackNotification);
        } else if (
            editable &&
            $dragged !== undefined &&
            releaseTarget !== undefined
        ) {
            // The drop was refused. A release inside the feedback rest debounce would otherwise
            // refuse silently — the mid-drag feedback is optimistic while the pointer moves — so
            // explain the refusal now with one simulation of the release target.
            const refusal = getDropConflicts(
                project,
                source,
                $dragged,
                releaseTarget,
            );
            applyDropConflicts(refusal);
            // Refused for a reason no conflict names. Still say so: a block
            // that goes back where it was, silently, reads as a broken editor.
            if (refusal.conflicts.length === 0)
                notify?.set({
                    id: DragFeedbackNotification,
                    content: {
                        path: (l) => l.ui.source.feedback.noDropTarget,
                    },
                    variant: 'error',
                });
            announceDropRefusal(refusal);
        } else if (editable && $dragged !== undefined) {
            // Released here with nothing to receive it. Say so and show it: a
            // drag that ends in nothing, silently, reads as a broken editor.
            notify?.set({
                id: DragFeedbackNotification,
                content: { path: (l) => l.ui.source.feedback.noDropTarget },
                variant: 'error',
            });
            if ($announce)
                $announce(
                    'ignored',
                    $locales.getLanguages()[0],
                    $locales.getPrimaryPlainText(
                        (l) => l.ui.source.feedback.noDropTarget,
                    ),
                );
        } else {
            // No drop was attempted; clear any leftover drag feedback.
            notify?.clear(DragFeedbackNotification);
        }

        // A press or a drag-select ends here. The caret was held back while
        // the gesture was in progress (see speakCaret), so say where it
        // settled once the gesture state below is cleared.
        const gestureMovedCaret = dragStartPosition !== undefined;

        // Release the dragged node.
        if (dragged) dragged.set(undefined);
        dragCandidate = undefined;
        dragPoint = undefined;
        dragStartPosition = undefined;
        lastDragTargetKey = undefined;
        lastResolvedTarget = undefined;
        clearTimeout(dragFeedbackTimer);
        dragConflictCache = new Map();

        // Cancel any pending touch long-press.
        clearDragLongPress();
        clearSelectLongPress();

        // Reset the insertion points.
        insertion.set(undefined);

        // Restore native touch behavior (scroll, etc.) for the next gesture.
        // We only set touch-action on actual drag-start so this is a no-op
        // for non-drag pointerups, but it keeps the editor in a clean state.
        // The CSS property name, not the DOM one: removeProperty looks the name
        // up as authored, so 'touchAction' silently removed nothing and left the
        // editor unscrollable for the rest of the session after any drag.
        if (editor) editor.style.removeProperty('touch-action');

        if (gestureMovedCaret || pendingCaretCause !== undefined) {
            pendingCaretCause ??= 'pointer-select';
            speakCaret();
        }
    }

    async function drop() {
        if ($dragged === undefined) return;
        if ($hovered === undefined && $insertion === undefined) return;

        // If there's a hovered node, prioritize that. Otherwise, choose the insertion point.
        const target = $hovered ?? $insertion;

        // Stale target guard for #1213: a mid-drag project revision (e.g. a temporal stream tick)
        // replaces the tree with new node identities while the drag stores still reference old nodes.
        // Targeting a since-replaced node would splice against a mismatched tree (corrupting it or
        // crashing), so no-op. handleRelease still clears the drag state afterward. (A rootless
        // dragged node is the normal palette-drop case, so we don't gate on it.)
        if (target === undefined || !project.contains(targetAnchorNode(target)))
            return;

        const [newProject, newSource, droppedNode] =
            target === undefined
                ? [undefined, undefined]
                : (dropNodeOnSource(project, source, $dragged, target) ?? [
                      undefined,
                      undefined,
                  ]);

        if (
            newProject === undefined ||
            droppedNode === undefined ||
            droppedNode.length === 0
        )
            return;

        // Set the caret to the first placeholder or the dragged node, or the node itself if there isn't one.
        const first = droppedNode[0];
        const last = droppedNode[droppedNode.length - 1];
        if (first === undefined || last === undefined) return;
        const newCaretPosition = first.getFirstPlaceholder() ?? first;
        // A run stays selected where it lands, so a follow-up drag or delete acts
        // on what was just moved. No addition is recorded for one: it's announced
        // in preference to the position, and would name one node out of several.
        // Built on the NEW source, because withRange checks that the two ends are
        // siblings — and the caret's own source is still the pre-drop one here,
        // where the dropped clones don't exist at all.
        const dropped =
            droppedNode.length > 1
                ? $caret
                      .withSource(newSource)
                      .withPosition(last)
                      .withRange(first)
                : $caret.withPosition(newCaretPosition).withAddition(first);
        // Whether the nodes came from outside the project (the palette, the
        // guide, an example) — a copy — or were moved from elsewhere in it.
        const copied = !$dragged.some((node) => project.contains(node));
        pendingCaretCause = 'drop';
        caret.set(dropped);

        // Update the project with the new source files
        Projects.reviseProject(
            newProject.withCaret(newSource, dropped.position, dropped.anchor),
        );

        // Say what moved and where it landed; the caret says only the node.
        if ($announce) {
            const said = describeEdit(
                source,
                newSource,
                dropped,
                { kind: 'drop', nodes: droppedNode, copied },
                $locales,
                newProject.getContext(newSource),
                $announcementVerbosity,
            );
            if (said !== undefined)
                $announce('edit', $locales.getLanguages()[0], said);
        }

        // Focus the node caret selected.
        grabFocus('Focusing editor on node drop.');
    }

    /**
     * Paste `text` at the caret. In blocks mode, if the paste would introduce a conflict it's rejected
     * (by Caret.insert) and we explain why at the bottom of the editor — the same "explain, don't just
     * block" feedback drag-and-drop gives — instead of the generic "would create an error" message.
     */
    function pasteWithFeedback(text: string) {
        const result = pasteText(
            text,
            $caret,
            project,
            $blocks,
            $locales,
            notify,
        );
        // `true` means a specific conflict explanation was shown, so there's nothing more to do.
        // Otherwise handleEdit applies the edit, or shows the generic ignored reason for a rejection.
        if (result !== true) handleEdit(result, IdleKind.Typed, true);
    }

    /** A stable string identity for a drop target, so we only recompute feedback when it changes. */
    function dropTargetKey(
        target: Node | InsertionPoint | AssignmentPoint,
    ): string {
        if (target instanceof InsertionPoint)
            return `i:${target.node.id}:${target.field}:${target.index}`;
        if (target instanceof AssignmentPoint)
            return `a:${target.parent.id}:${target.field}`;
        return `n:${target.id}`;
    }

    /**
     * While dragging, explain at the bottom of the editor what dropping on the target under the pointer
     * would do: a red rejection if it would introduce a blocking (structural) conflict (the drop is then
     * disallowed), or an amber warning if it would only introduce a permitted semantic conflict (a type
     * mismatch, an unknown name). Also records `currentTargetPermitted` so the highlight pass can gate
     * the 'match' highlight without re-simulating. Only re-simulates when the pointer moves to a new
     * target, since dragged + source are constant during a drag.
     */
    function updateDragFeedback() {
        // No feedback (and no valid drop) when there's no drag, or in a read-only editor where
        // drag-and-drop is disabled.
        if (!editable || $dragged === undefined) {
            lastDragTargetKey = undefined;
            clearTimeout(dragFeedbackTimer);
            currentTargetPermitted = true;
            validDropTarget = false;
            return;
        }

        // The target that would receive the drop right now (insertion and hovered are mutually exclusive).
        // Only give feedback for actual drop candidates: an insertion/assignment point, or a hovered node
        // that is a structurally valid drop target.
        const target = $hovered ?? $insertion;
        const isCandidate =
            target instanceof InsertionPoint ||
            target instanceof AssignmentPoint ||
            (target instanceof Node &&
                isValidDropTarget(project, $dragged, target));
        if (target === undefined || !isCandidate) {
            currentTargetPermitted = true;
            validDropTarget = false;
            if (lastDragTargetKey !== undefined) {
                lastDragTargetKey = undefined;
                clearTimeout(dragFeedbackTimer);
                notify?.clear(DragFeedbackNotification);
            }
            return;
        }

        // Same target as last move? Nothing to recompute (currentTargetPermitted already set for it).
        const key = dropTargetKey(target);
        if (key === lastDragTargetKey) return;
        lastDragTargetKey = key;
        clearTimeout(dragFeedbackTimer);

        // A target we already simulated during this drag: apply the cached verdict.
        const cached = dragConflictCache.get(key);
        if (cached !== undefined) {
            applyDropConflicts(cached);
            return;
        }

        // Optimistic while the pointer is MOVING: the target is structurally
        // valid (established above), so permit it and clear any stale
        // explanation. The drop simulation is a full-project conflict analysis —
        // running it for every target the pointer crosses froze drags for tens
        // of seconds on large sources — so it runs only once the pointer RESTS
        // on the target; handleRelease's resolvePermittedDropTarget remains the
        // authoritative gate, so a blocked target can never actually drop.
        currentTargetPermitted = true;
        validDropTarget = true;
        notify?.clear(DragFeedbackNotification);
        const draggedNow = $dragged;
        dragFeedbackTimer = setTimeout(() => {
            // Still the same drag and the same target?
            if (
                lastDragTargetKey !== key ||
                dragged === undefined ||
                get(dragged) !== draggedNow
            )
                return;
            const result = getDropConflicts(
                project,
                source,
                draggedNow,
                target,
            );
            // A release lands on the nearest enclosing node the drop fits
            // cleanly, which may not be the one outlined. Outline that one now,
            // so what is shown is what a release will replace.
            const landing =
                target instanceof Node && result.conflicts.length > 0
                    ? resolvePermittedDropTarget(
                          project,
                          source,
                          draggedNow,
                          target,
                      )
                    : target;
            if (
                landing instanceof Node &&
                landing !== target &&
                lastResolvedTarget !== undefined &&
                lastResolvedTarget.resolved === target
            ) {
                lastResolvedTarget = {
                    ...lastResolvedTarget,
                    resolved: landing,
                };
                lastDragTargetKey = dropTargetKey(landing);
                hovered.set(landing);
                const landed = getDropConflicts(
                    project,
                    source,
                    draggedNow,
                    landing,
                );
                dragConflictCache.set(lastDragTargetKey, landed);
                applyDropConflicts(landed);
                return;
            }
            dragConflictCache.set(key, result);
            applyDropConflicts(result);
        }, DRAG_FEEDBACK_REST_MS);
    }

    /** Apply a drop simulation's verdict: permission flags + the conflict explanation. */
    function applyDropConflicts({
        conflicts,
        project: dropped,
    }: {
        conflicts: Conflict[];
        project: Project;
    }) {
        // Blocking (structural) conflicts make the drop invalid; semantic conflicts are
        // permitted but worth flagging. Explain the blocker first if there is one.
        const blocking = conflicts.filter((c) => c.isBlocking());
        currentTargetPermitted = blocking.length === 0;
        validDropTarget = blocking.length === 0;
        const relevant = blocking.length > 0 ? blocking : conflicts;
        const conflict = relevant[0];
        if (conflict === undefined) {
            // Clean drop: no feedback.
            notify?.clear(DragFeedbackNotification);
            return;
        }
        notify?.set({
            id: DragFeedbackNotification,
            content: {
                // Frame the conflict message so it's clear what it's about: a
                // blocked drop can't happen; a warned one can, with a conflict.
                prefix:
                    blocking.length > 0
                        ? (l) => l.ui.source.feedback.cantDrop
                        : (l) => l.ui.source.feedback.dropWarning,
                markup: explainDropConflict(conflict, dropped),
            },
            // Red when the drop is blocked, amber when it's permitted with a semantic conflict.
            variant: blocking.length > 0 ? 'error' : 'warning',
        });
    }

    /** A drop conflict's explanation, resolved against the simulated project
     *  the conflict's nodes live in. */
    function explainDropConflict(conflict: Conflict, dropped: Project) {
        const droppedContext = dropped.getContext(dropped.getMain());
        const nodes = conflict.getMessage(droppedContext, Templates);
        return nodes.explanation(
            $locales,
            dropped.getNodeContext(nodes.node) ?? droppedContext,
        );
    }

    /** Say that a release refused the drop, and why when a conflict says. The
     *  footer notice has no live region, and a refusal is the same event each
     *  time, so it goes on `ignored`, which re-presents identical text. */
    function announceDropRefusal({
        conflicts,
        project: dropped,
    }: {
        conflicts: Conflict[];
        project: Project;
    }) {
        if (!$announce) return;
        const blocking = conflicts.find((conflict) => conflict.isBlocking());
        const prefix = $locales.getPrimaryPlainText(
            (l) => l.ui.source.feedback.cantDrop,
        );
        $announce(
            'ignored',
            $locales.getLanguages()[0],
            blocking === undefined
                ? prefix
                : `${prefix} ${spokenMarkup(
                      explainDropConflict(blocking, dropped).toText(),
                      $locales.getLocale(),
                  )}`,
        );
    }

    function handlePointerDown(event: PointerEvent) {
        if (event.button !== 0) return;

        // A click is a discrete action — clear any defer flag left set by a
        // prior held-key flurry so the description block, editors-store
        // publish, and announcer all update immediately on the new caret
        // rather than waiting for the 1s idle timeout.
        deferDisplayUpdate = false;

        // Clear any existing large deletion notification when user clicks to clear selection
        notify?.clear(LargeDeletionNotification);
        // Clear any stale drag/paste feedback as a new gesture begins.
        notify?.clear(DragFeedbackNotification);
        notify?.clear(PasteFeedbackNotification);
        lastDragTargetKey = undefined;
        event.preventDefault();
        event.stopPropagation();

        // A click on the same token as the previous one (soon enough after it)
        // is a continued multi-click: select that token, then climb one ancestor
        // for each further click, stopping at the root. Otherwise it's a fresh
        // click, so record the token and place a position caret as usual. We
        // resolve the click's source index and find the token it falls in rather
        // than comparing the node under the pointer, since the index→token
        // mapping is stable across the layout shift that placing a caret causes.
        const clickIndex = getCaretPositionAt(
            $caret,
            event,
            getTokenViews,
            editor,
            $blocks,
            getAxes(),
        );
        // Resolve the element under the pointer once so placeCaretAt can reuse it
        // (and clickIndex) instead of re-running the hit-test and the (possibly
        // O(all-token)) getCaretPositionAt a second time.
        const clickEl = document.elementFromPoint(event.clientX, event.clientY);
        // A press on the far half of a token's last character resolves to the
        // index after it, which belongs to the next token, so a double-click
        // selected the neighbor. Trust the token that was actually pressed.
        const pressed = getNodeAt(source, event, true, clickEl);
        let clickToken =
            pressed instanceof Token
                ? pressed
                : clickIndex === undefined
                  ? undefined
                  : source.getTokenAt(clickIndex, true);
        // If the click landed in the empty space after a line (the resolved
        // position is the line's terminating newline, or the very end of the
        // source), getTokenAt maps it to the *next* line's first token via that
        // token's leading space. For selection, prefer the last token of the
        // clicked line, so step back one token in the source's token stream.
        if (
            clickToken !== undefined &&
            clickToken !== pressed &&
            clickIndex !== undefined &&
            (clickIndex >= source.getCode().getLength() ||
                source.getCode().at(clickIndex) === '\n')
        ) {
            const index = source.tokens.indexOf(clickToken);
            if (index > 0) clickToken = source.tokens[index - 1];
        }
        // Never select the program's end token (the last token in the source);
        // clicking at or after the last token can resolve to it via its leading
        // space. Use the last token of the program before the end token instead.
        if (
            clickToken !== undefined &&
            clickToken === source.tokens[source.tokens.length - 1]
        )
            clickToken =
                source.tokens.length > 1
                    ? source.tokens[source.tokens.length - 2]
                    : undefined;
        // If the resolved token was folded out of the DOM (a click at a folded
        // header's end resolves to the boundary that getTokenAt maps to the
        // hidden value's first token), step back to the nearest visible token so
        // multi-click selection climbs from the visible header, not a collapsed
        // node. Use the rendered-id set (the shared source of truth) rather than
        // a per-token DOM query. An empty set means the editor isn't mounted yet
        // (or the DOM is stale mid-render); skip rather than unwind to nothing.
        const renderedForClick = renderedTokenIds(getTokenViews);
        if (renderedForClick.size > 0)
            while (
                clickToken !== undefined &&
                !renderedForClick.has(clickToken.id)
            )
                clickToken = source.getTokenBefore(clickToken);
        const sameLocation =
            clickToken !== undefined &&
            clickToken === lastClickToken &&
            event.timeStamp - lastClickTime < MULTI_CLICK_MS;
        lastClickTime = event.timeStamp;

        if (sameLocation) {
            clickDepth += 1;
        } else {
            clickDepth = 0;
            lastClickToken = clickToken;
        }

        if (clickDepth === 0 || lastClickToken === undefined) {
            placeCaretAt(event, { el: clickEl, index: clickIndex });
        } else {
            // In blocks the first click already selected the whole number, so a
            // double-click keeps it, and climbing starts from there.
            const number = $blocks
                ? getPressedNumber(lastClickToken)
                : undefined;
            let node: Node = number ?? lastClickToken;
            for (let i = 0; i < clickDepth - 1; i++) {
                const parent = source.root.getParent(node);
                if (parent === undefined) break;
                node = parent;
            }
            caret.set($caret.withPosition(node));
            // Remember where the drag started so a subsequent drag can extend
            // the selected node into a range (see handlePointerMove). Unlike
            // placeCaretAt, there's no numeric position to anchor on yet; the
            // anchor is derived from the node's token boundaries when the drag
            // actually begins.
            dragPoint = { x: event.clientX, y: event.clientY };
        }

        // After we handle the click, focus on keyboard input, in case it's not focused.
        grabFocus('Focusing editor on pointer down.');
    }

    /** The number literal a pressed token is the digits of, if it is one. */
    function getPressedNumber(
        token: Node | undefined,
    ): NumberLiteral | undefined {
        if (!(token instanceof Token) || !token.isSymbol(Sym.Number))
            return undefined;
        const literal = source.root.getParent(token);
        return literal instanceof NumberLiteral ? literal : undefined;
    }

    // `hit` carries the pointer hit-test handlePointerDown already computed: the
    // resolved element under the pointer (so getNodeAt reuses it instead of a
    // second elementFromPoint) and the caret index (so we don't recompute
    // getCaretPositionAt — the expensive call, which can sweep every token).
    function placeCaretAt(
        event: PointerEvent,
        hit: { el: Element | null; index: number | undefined },
    ) {
        if (editor === null) return;

        // If the token is over an empty list, insertion point for that list.
        const empty = $blocks ? getEmptyList(source, event) : undefined;
        // In blocks mode, a click on a blank line's `.break` div places the caret
        // at that line's beginning (the only navigable blocks-mode whitespace).
        const breakPosition = $blocks
            ? getBreakPosition(source, event)
            : undefined;
        const tokenUnderPointer = getNodeAt(source, event, true, hit.el);
        const nonTokenNodeUnderPointer = getNodeAt(
            source,
            event,
            false,
            hit.el,
        );
        const number = $blocks
            ? getPressedNumber(tokenUnderPointer)
            : undefined;
        // When shift-dragging from within the current node selection, keep and
        // drag that whole selection rather than re-selecting the smaller node
        // under the pointer. Without shift the drag falls through to normal
        // range selection.
        const selectedNode =
            $caret.position instanceof Node ? $caret.position : undefined;
        // Pressing anywhere inside a RUN picks up the whole run, with no modifier:
        // the run is the unit the creator built, and re-selecting one node of it
        // would throw that away. A single node still needs shift, so pressing a
        // child of a selected node keeps selecting the child as it always has.
        const draggingRun =
            $caret.isRangeOfNodes() &&
            nonTokenNodeUnderPointer !== undefined &&
            $caret
                .getSelectedNodes()
                .some((node) => node.contains(nonTokenNodeUnderPointer));
        const draggingSelection =
            draggingRun ||
            (event.shiftKey &&
                selectedNode !== undefined &&
                nonTokenNodeUnderPointer !== undefined &&
                selectedNode.contains(nonTokenNodeUnderPointer));
        const newPosition = draggingSelection
            ? selectedNode
            : // If there's an ampty position, use that.
              empty !== undefined
              ? empty
              : // If over a blank line's break in blocks mode, use its beginning.
                breakPosition !== undefined
                ? breakPosition
                : // In blocks, a number is selected whole, so that typing replaces it rather
                  // than making 34 out of 3. Pressing a selected one places the caret inside.
                  number !== undefined && $caret.position !== number
                  ? number
                  : // If in blocks mode and over an editable text token, get the caret position
                    $blocks &&
                      tokenUnderPointer instanceof Token &&
                      Caret.isTokenTextBlockEditable(
                          tokenUnderPointer,
                          source.root.getParent(tokenUnderPointer),
                      )
                    ? hit.index
                    : // If shift is down or in blocks mode and not over an editable text token, select the non-token node at the position.
                      (event.shiftKey || $blocks) &&
                        nonTokenNodeUnderPointer !== undefined
                      ? nonTokenNodeUnderPointer
                      : // If the node is a placeholder token, select it's placeholder ancestor
                        tokenUnderPointer instanceof Token &&
                          tokenUnderPointer.isSymbol(Sym.Placeholder)
                        ? source.root
                              .getAncestors(tokenUnderPointer)
                              .find((a) => a.isPlaceholder())
                        : // Otherwise choose an index position under the mouse
                          hit.index;
        // The run to pick up, read before the caret moves: repositioning collapses
        // a selection, so asking afterward would always find just one node.
        const runUnderPointer = draggingRun
            ? $caret.getSelectedNodes()
            : undefined;

        // If we found a position, set it and reset the ignore feedback.
        // Pressing inside a run leaves the caret alone — the press is the start of
        // dragging what's selected, not a request to select something smaller.
        if (newPosition !== undefined && !draggingRun) {
            pendingCaretCause = 'pointer';
            caret.set($caret.withPosition(newPosition));
            resetIgnored(true);
            caretSetByPointer = true;
            dragStartPosition = newPosition;
            setTimeout(() => {
                caretSetByPointer = false;
            }, 100);
        }

        // Mark that the creator might want to drag the node under the pointer and remember where the click started.
        // We deliberately do NOT preventDefault or set touch-action here:
        // doing so on touch-start commits iOS to "this isn't a scroll" before
        // we know the user's intent, breaking scrolling in blocks mode. The
        // suppression is deferred to the moment a drag actually starts (in
        // handleEditHover for mouse, or the long-press timer for touch).
        dragPoint = { x: event.clientX, y: event.clientY };

        // Text mode: arm the selection dwell. Until it fires, a moving finger is a
        // scroll and the range-select branch stays out of the way. This sits
        // outside the drag-candidate block below on purpose — in text mode there
        // is never a candidate, so arming it in there never fired at all.
        if (event.pointerType === 'touch' && !$blocks) {
            clearSelectLongPress();
            selectLongPressTimer = setTimeout(() => {
                selectLongPressTimer = undefined;
                touchSelecting = true;
            }, SELECT_LONG_PRESS_MS);
        }

        // Drag requires the editor to be editable, or an explicit drag source
        // (a read-only example you can still drag nodes out of). The previous
        // condition (`editable ? $blocks || event.shiftKey : $blocks`)
        // inadvertently allowed dragging in read-only blocks mode.
        if (
            (editable || dragSource) &&
            nonTokenNodeUnderPointer &&
            ($blocks || event.shiftKey)
        ) {
            dragCandidate = runUnderPointer
                ? runUnderPointer
                : draggingSelection && selectedNode !== undefined
                  ? [selectedNode]
                  : // In blocks, a block's label picks up the block.
                    [
                        $blocks && !event.shiftKey
                            ? getWhole(project, nonTokenNodeUnderPointer)
                            : nonTokenNodeUnderPointer,
                    ];

            // The source, its program, and the root block have no field anywhere to be dropped
            // into, so a drag would start and silently go nowhere. Don't pick them up.
            if (
                dragCandidate.some(
                    (node) =>
                        node instanceof Source ||
                        node instanceof Program ||
                        (node instanceof Block && node.isRoot()),
                )
            )
                dragCandidate = undefined;
            // A node nothing can stand in for — a definition's names, say —
            // would be copied rather than moved, with nothing saying so.
            // Refuse the pickup and say why. An example's nodes are copies
            // by design, so a drag source is exempt.
            else if (!dragSource && !canVacate(project, dragCandidate)) {
                const first = dragCandidate[0];
                if (first !== undefined && $announce)
                    $announce(
                        'ignored',
                        $locales.getLanguages()[0],
                        $locales
                            .concretize((l) => l.ui.edit.cannotPickUp, {
                                node: first.getLabel($locales),
                            })
                            .toText(),
                    );
                dragCandidate = undefined;
            }

            // A drag may end in a different editor (an example's nodes are
            // dragged into the project; a source's into another tile).
            // Release the implicit pointer capture the browser sets on
            // pointerdown for touch — mouse has none — or pointermove/up stay
            // captured here and the other editor never receives the drop.
            if (event.target instanceof Element)
                event.target.releasePointerCapture(event.pointerId);

            // Touch input: gate drag on a long-press so scroll swipes still
            // scroll. Mouse/trackpad still uses the existing pixel
            // threshold check in handleEditHover.
            if (
                event.pointerType === 'touch' &&
                dragged !== undefined &&
                dragCandidate !== undefined
            ) {
                const candidate = dragCandidate;
                clearDragLongPress();
                dragLongPressTimer = setTimeout(
                    () => {
                        dragLongPressTimer = undefined;
                        // Only commit if still the same candidate (the user
                        // didn't release or move enough to cancel) and we
                        // haven't already started a drag.
                        if (
                            dragCandidate === candidate &&
                            $dragged === undefined &&
                            dragged !== undefined
                        ) {
                            dragged.set(candidate);
                            dragCandidate = undefined;
                            dragPoint = undefined;
                            if (editor) editor.style.touchAction = 'none';
                        }
                        // A press held on a "▾" has already waited this long.
                    },
                    wasHeld(event) ? 0 : DRAG_LONG_PRESS_MS,
                );
            }
        }
    }

    function exceededDragThreshold(event: PointerEvent) {
        return (
            dragPoint !== undefined &&
            Math.sqrt(
                Math.pow(event.clientX - dragPoint.x, 2) +
                    Math.pow(event.clientY - dragPoint.y, 2),
            ) >= 10
        );
    }

    function handlePointerMove(event: PointerEvent) {
        if (editor === null) return;

        // Touch input: if the finger drifts during the long-press window,
        // the user is scrolling, not pressing-and-holding. Cancel the
        // pending drag so subsequent moves go to the browser as scroll.
        const drifted =
            dragPoint !== undefined &&
            Math.sqrt(
                Math.pow(event.clientX - dragPoint.x, 2) +
                    Math.pow(event.clientY - dragPoint.y, 2),
            ) >= DRAG_LONG_PRESS_CANCEL_PX;
        if (dragLongPressTimer !== undefined && drifted) {
            clearDragLongPress();
            dragCandidate = undefined;
        }
        // Same for the selection dwell: a finger that moves before it fires is
        // scrolling, so give the gesture back to the browser.
        if (selectLongPressTimer !== undefined && drifted)
            clearSelectLongPress();

        // Handle an edit
        handleEditHover(event);

        // If the primary button is held and we have a drag start position,
        // update the selection if the pointer has moved to a different character position
        // AND has moved enough pixels to indicate intentional dragging (not click micro-movement).
        if (
            event.buttons === 1 &&
            $dragged === undefined &&
            dragPoint !== undefined &&
            !$blocks &&
            // A finger only selects once it has dwelled; before that the swipe
            // belongs to the scroller. Mouse and pen keep the pixel threshold.
            (event.pointerType !== 'touch' || touchSelecting) &&
            exceededDragThreshold(event)
        ) {
            // Dragging to select. What's under the pointer?
            const position = getCaretPositionAt(
                $caret,
                event,
                getTokenViews,
                editor,
                $blocks,
                getAxes(),
            );
            if (typeof position === 'number') {
                // If a node is currently selected (e.g. via double-click), there's
                // no numeric anchor yet. Convert the node selection into a range
                // anchor: the node's token start or end position, whichever is
                // nearest the pointer.
                if (
                    dragStartPosition === undefined &&
                    $caret.position instanceof Node
                ) {
                    const start = source.getNodeFirstPosition($caret.position);
                    const end = source.getNodeLastPosition($caret.position);
                    if (start !== undefined && end !== undefined)
                        dragStartPosition =
                            Math.abs(position - start) <=
                            Math.abs(position - end)
                                ? start
                                : end;
                }

                // Only create a range if the pointer resolved to a different numeric character position.
                if (
                    typeof dragStartPosition === 'number' &&
                    position !== dragStartPosition
                )
                    caret.set(
                        $caret.withPosition([dragStartPosition, position]),
                    );
            }
        }

        // Hover debug stuff when debugging.
        if (inStepMode()) handleDebugHover(event);
    }

    /** The structural replacement-target resolution, memoized on (raw node,
     * dragged node) — see lastResolvedTarget. Structural only: the conflict-
     * checked resolution ran a full-project analysis per ancestor per crossed
     * node, freezing the drag; conflicts refine in updateDragFeedback's rest
     * debounce and gate the actual drop in handleRelease. */
    function resolveReplacementTargetMemoized(
        under: Node,
        dragged: Node[],
    ): Node {
        const firstDragged = dragged[0];
        if (
            lastResolvedTarget !== undefined &&
            lastResolvedTarget.underId === under.id &&
            lastResolvedTarget.draggedId === firstDragged?.id
        )
            return lastResolvedTarget.resolved;
        const resolved = resolveStructuralReplacementTarget(
            project,
            dragged,
            under,
        );
        if (firstDragged !== undefined)
            lastResolvedTarget = {
                underId: under.id,
                draggedId: firstDragged.id,
                resolved,
            };
        return resolved;
    }

    function handleEditHover(event: PointerEvent) {
        if (editor === null) return;

        // Update the selecting state
        selectingWithShift = event.shiftKey && dragCandidate === undefined;

        // Resolve the element under the pointer once (a forced reflow). For a
        // plain hover that stayed within the same element, the hovered node can't
        // have changed, so skip the rest — re-running the hit-tests and store
        // writes is the dominant per-pointermove cost (especially in WebKit). A
        // drag or shift-select still tracks sub-token movement, so it proceeds.
        const el = document.elementFromPoint(event.clientX, event.clientY);
        // Proceed (don't short-circuit) whenever a pointer-drag interaction needs
        // sub-token tracking: an active drag, a pending drag candidate about to
        // cross the start threshold, or a shift-select extending a range.
        const draggingOrSelecting =
            $dragged !== undefined ||
            dragCandidate !== undefined ||
            selectingWithShift;
        if (el === lastHoverElement && !draggingOrSelecting) return;
        lastHoverElement = el;

        // Blocks mode: mark the INNERMOST hovered editable block with `.lifted`
        // (the hover raise). This used to be a `:has(descendant:hover)`
        // suppression in NodeView's CSS, but `:has()` makes WebKit re-check
        // ancestor invalidation on every insertion of the argument's classes —
        // and `.node-view` is inserted en masse during windowed scrolling — plus
        // the `:hover` inside it re-evaluates per frame as content moves under
        // the cursor. A direct class swap is O(1) per hover change.
        if ($blocks)
            setLiftedBlock(
                el?.closest('.node-view.block.editable:not(.Token)') ?? null,
            );

        // By default, set the hovered state to whatever node is under the mouse. While dragging,
        // elevate it to the smallest enclosing node the drop is permitted on, so dropping on a
        // node whose most-specific view can't accept the drag (e.g. a call's function name) replaces
        // the enclosing node that can. Memoized so the ancestor walk only runs when the raw node
        // under the pointer changes. Reuse `el` so we don't hit-test the same point twice.
        const under = getNodeAt(source, event, false, el);
        const newHovered =
            editable && $dragged !== undefined && under !== undefined
                ? resolveReplacementTargetMemoized(
                      $blocks ? getWhole(project, under) : under,
                      $dragged,
                  )
                : under;
        if (newHovered !== get(hovered)) hovered.set(newHovered);
        const newHoveredAny = getNodeAt(source, event, true, el);
        if (newHoveredAny !== get(hoveredAny)) hoveredAny.set(newHoveredAny);

        // If we have a drag candidate and it's past 5 pixels from the start point, set the insertion points to whatever points are under the mouse.
        if (
            dragged &&
            dragCandidate &&
            exceededDragThreshold(event) &&
            event.buttons === 1
        ) {
            dragged.set(dragCandidate);
            dragCandidate = undefined;
            dragPoint = undefined;
            // Snapshot token positions NOW, before any insertion marker renders,
            // so the marker's own layout reflow can't shift them mid-drag and make
            // the blank-line insertion resolution oscillate. The source can't change
            // during a drag, so these frozen positions stay correct until drop.
            dragTokenRects = new Map(
                getTokenViews().map((tv): [HTMLElement, DOMRect] => [
                    tv,
                    tv.getBoundingClientRect(),
                ]),
            );
            // Drag has actually started — now suppress native scroll/zoom
            // for the rest of this gesture. Doing this on pointerdown would
            // break iOS scrolling because Safari commits the gesture's
            // intent (scroll vs custom) at touch-start.
            event.preventDefault();
            if (editor) editor.style.touchAction = 'none';
        }

        // Update insertion points if something is dragged and hovered isn't a placeholder. Drag-and-drop
        // is disabled in a read-only editor, so it ignores the dragged node entirely (no insertion
        // points, no drop feedback).
        if (
            editable &&
            $dragged &&
            !($hovered instanceof ExpressionPlaceholder) &&
            !($hovered instanceof TypePlaceholder)
        ) {
            let insertionPoint: InsertionPoint | AssignmentPoint | undefined =
                undefined;

            // In blocks mode? Handle the case of empty and insert.
            if ($blocks) {
                insertionPoint = getBlockInsertionPoint(
                    context,
                    event,
                    $dragged,
                    getAxes(),
                );
            }
            // Get the insertion points at the current pointer position
            // And filter them by kinds that match, getting the field's allowed types,
            // and seeing if the dragged node is an instance of any of the dragged types.
            // This only works if the types list contains a single item that is a list of types.
            else {
                insertionPoint = getTextInsertionPointsAt(
                    $caret,
                    event,
                    getTokenViews,
                    editor,
                    $blocks,
                    getAxes(),
                    dragTokenRects
                        ? (el) =>
                              dragTokenRects?.get(el) ??
                              el.getBoundingClientRect()
                        : undefined,
                ).filter((insertion) => {
                    const kind = insertion.node.getFieldKind(insertion.field);
                    // The same structural check the blocks path uses, so they can't drift apart.
                    return (
                        kind !== undefined &&
                        $dragged !== undefined &&
                        kindAcceptsDrop(kind, $dragged)
                    );
                })[0];
            }

            // Set the insertion, whatever we found.
            insertion.set(insertionPoint);

            // If we found one, unset the hovered. We don't do both at the same time.
            if (insertionPoint) hovered.set(undefined);
        } else insertion.set(undefined);

        // Explain the target under the pointer if dropping there would produce a conflict.
        updateDragFeedback();
    }

    function handleDebugHover(event: PointerEvent) {
        const node = getNodeAt(source, event, false);

        // If the node is associated with a step, set it, otherwise unset it.
        const next =
            evaluator.isDone() || node === undefined
                ? undefined
                : evaluator.getEvaluableNode(node);
        if (next !== get(hovered)) hovered.set(next);
    }

    /** The browser took the gesture — as a scroll, most often. Drop everything we
     *  were tracking; without this the editor keeps a stale drag point and any
     *  imperative touch-action, and the next tap behaves as if mid-drag. */
    function handlePointerCancel() {
        clearDragLongPress();
        clearSelectLongPress();
        dragCandidate = undefined;
        dragPoint = undefined;
        dragStartPosition = undefined;
        if (editor) editor.style.removeProperty('touch-action');
    }

    function handlePointerLeave() {
        hovered.set(undefined);
        insertion.set(undefined);
        // A "can't drop there" about a target the pointer has left is stale.
        notify?.clear(DragFeedbackNotification);
        // Re-resolve on re-entry: the hovered state was just cleared, so a
        // return to the same element must not be short-circuited.
        lastHoverElement = null;
        setLiftedBlock(null);
    }

    /** The blocks-mode block currently raised by hover (see handleEditHover). */
    let liftedBlock: Element | null = null;
    function setLiftedBlock(next: Element | null) {
        if (next === liftedBlock) return;
        liftedBlock?.classList.remove('lifted');
        next?.classList.add('lifted');
        liftedBlock = next;
    }

    // When the menu changes to undefined, focus back on this source.
    $effect(() => {
        if (menu === undefined && wasFocusedBeforeMenu)
            grabFocus('Restoring editor focus after menu is hidden.');
    });

    /** Open the menu at an anchor. A menu at a text caret is `live`: focus
     *  stays here so typing narrows it, this editor routes its keys
     *  (handleLiveMenuKey) and announces its selection, and the caret effect
     *  re-asks it as the name under the caret grows (liveMenuFollows). It
     *  opens with nothing selected: Down enters it. */
    async function showMenu(
        anchor: CaretPosition | FieldPosition,
        live = false,
        /** More fields whose additions join this menu: one "+" for neighbors. */
        also: FieldPosition[] = [],
    ) {
        if (!editable) return;

        wasFocusedBeforeMenu = focused;

        // Wait for everything to be updated so we have a fresh context
        await tick();

        // Get the unique valid edits at the caret.
        const editsAt = (position: FieldPosition | undefined) =>
            getEditsAt(
                project,
                $caret,
                position,
                $locales,
                concepts,
                CharactersDB.getAvailableCharacterNamesForAutocomplete(),
                // Only what is already loaded: opening the menu must not fetch anyone's code,
                // and a creator who has never published has nothing to offer anyway.
                DB.MaybeKits?.getOwnedKits().map((kit) => ({
                    name: kit.name,
                    version: kit.latest,
                })),
            );
        let revisions = [
            ...editsAt(isFieldPosition(anchor) ? anchor : undefined),
            ...also.flatMap((position) => editsAt(position)),
        ];
        // If in blocks mode, filter edits that would create blocking (structural) conflicts.
        if ($blocks) {
            // Make a mapping of sources to revisions. A revision whose edit isn't a
            // [Source, Caret] pair is a bare caret move or undefined — no source change to
            // gate — so it passes through unfiltered by construction.
            const revisionToSource = new Map<Revision, Source>();
            for (const revision of revisions) {
                const edit = revision.getEdit($locales);
                const source = Array.isArray(edit) ? edit[0] : undefined;
                if (source) revisionToSource.set(revision, source);
            }
            // Find the new conflicts for each revision.
            const newConflicts = project.getNewConflictsBatch(
                source,
                Array.from(revisionToSource.values()),
            );
            // Filter the revisions by those that don't create conflicts.
            revisions = revisions.filter((revision) => {
                const source = revisionToSource.get(revision);
                const conflicts = source
                    ? (newConflicts.get(source) ?? [])
                    : [];
                return conflicts.length === 0;
            });
        }
        // What the menu can *do* to the selection, as opposed to change it
        // into. Computed here, on open, rather than anywhere that renders: it
        // asks the evaluator for the selection's value and `canExport` whether
        // it is worth a file, and neither belongs on a per-keystroke path.
        const actions = getActionsAt(
            $caret,
            $evaluation?.evaluator,
            (value) => {
                if (exportRequest) exportRequest.value = value;
            },
        );

        // Set the menu.
        if (concepts) {
            menu = new Menu(
                project,
                source,
                anchor,
                revisions,
                actions,
                undefined,
                concepts,
                // A live menu opens with nothing selected; Down enters it.
                [live ? -1 : 0, undefined],
                handleMenuItem,
                live,
            );
            // A live menu is driven from the code, so the keys must arrive
            // here: opened from the toolbar, focus was on its button.
            if (live) grabFocus('Focusing the code for a live menu.');
            announceMenuOpened(menu, revisions.length + actions.length);
        }
    }

    /** Say that the menu opened and how much it offers; nothing is a refusal,
     *  so it goes on `ignored`, which re-presents the same words. A live menu
     *  keeps focus in the code, so its selection is announced too; a menu that
     *  took focus is read by its focused item. */
    function announceMenuOpened(opened: Menu, count: number) {
        if (!$announce) return;
        const language = $locales.getLanguages()[0];
        if (count === 0) {
            $announce(
                'ignored',
                language,
                $locales.getPrimaryPlainText((l) => l.ui.feedback.menuEmpty),
            );
            return;
        }
        $announce(
            'menu',
            language,
            $locales
                .concretize((l) => l.ui.feedback.menuOpened, { count })
                .toText(),
        );
    }

    /** Say which item a live menu has selected. */
    function announceMenuSelection(open: Menu) {
        if (!$announce) return;
        const label = menuSelectionLabel(open, $locales);
        if (label !== undefined)
            $announce('menu', $locales.getLanguages()[0], label);
    }

    /** Whether the open menu is closing because an item was chosen, in which
     *  case the edit is its result and there is nothing to add. */
    let menuChosen = false;
    let menuWasOpen = false;

    /** Say when the menu closes without a choice — Escape, a click away, a
     *  caret move — whichever side closed it (ProjectView's Escape handler
     *  clears the bound menu directly). */
    $effect(() => {
        const open = menu !== undefined;
        untrack(() => {
            if (menuWasOpen && !open && !menuChosen && $announce)
                $announce(
                    'menu',
                    $locales.getLanguages()[0],
                    $locales.getPrimaryPlainText(
                        (l) => l.ui.feedback.menuClosed,
                    ),
                );
            if (!open) menuChosen = false;
            menuWasOpen = open;
        });
    });

    function hideMenu(reason: 'dismissed' | 'chosen' = 'dismissed') {
        if (reason === 'chosen') menuChosen = true;
        menu = undefined;
        wasFocusedBeforeMenu = false;
    }

    function toggleMenu() {
        // At a text caret the menu is live, so typing narrows it.
        return menu === undefined
            ? showMenu($caret.position, $caret.isPosition())
            : hideMenu();
    }

    /** The keys a live menu takes while focus stays in the code: Down enters
     *  it, then up and down move its selection (up from the first item leaves
     *  it), right and left enter and leave a group, Home and End jump, Enter
     *  chooses, Escape closes. Anything else — a letter above
     *  all — is the editor's, and the caret effect re-asks the menu after it.
     *  Chorded keys stay the editor's too, so Ctrl+↓ still toggles the menu. */
    function handleLiveMenuKey(event: KeyboardEvent): boolean {
        if (menu === undefined || !menu.isLive()) return false;
        if (event.altKey || event.ctrlKey || event.metaKey) return false;
        // Not entered yet: only Down (enter) and Escape (dismiss) are the
        // menu's. Enter is still a new line, and the other keys still move
        // the caret, which closes the menu like any move elsewhere.
        if (!menu.hasSelection()) {
            if (event.key === 'ArrowDown') {
                menu = menu.down();
                announceMenuSelection(menu);
                return true;
            }
            if (event.key === 'Escape') {
                hideMenu();
                return true;
            }
            return false;
        }
        let next: Menu;
        switch (event.key) {
            case 'ArrowDown':
                next = menu.down();
                break;
            case 'ArrowUp':
                next = menu.up();
                break;
            case 'ArrowRight':
                if (
                    !(menu.getSelection() instanceof RevisionSet) ||
                    menu.inSubmenu()
                )
                    return false;
                next = menu.in();
                break;
            case 'ArrowLeft':
                if (!menu.inSubmenu()) return false;
                next = menu.out();
                break;
            case 'Home':
                next = menu.toStart();
                break;
            case 'End':
                next = menu.toEnd();
                break;
            case 'Escape':
                hideMenu();
                return true;
            case 'Enter':
                if (menu.doEdit($locales, menu.getSelection()))
                    hideMenu('chosen');
                return true;
            default:
                return false;
        }
        menu = next;
        announceMenuSelection(next);
        return true;
    }

    // Toggle the search field (Cmd/Ctrl+F). EditorSearch focuses the field on
    // open and clears the query on close, so flipping the flag is enough.
    function toggleSearch() {
        if (!searchable) return;
        searchActive = !searchActive;
    }

    // Move the caret to the next match after the current position, cycling back
    // to the first after the last (Cmd/Ctrl+G, or Enter in the search field).
    // Returns whether it handled the keystroke.
    function goToNextMatch(): boolean {
        if (!searchActive) return false;
        const matches = searchMatches;
        if (matches.length === 0) {
            // A refusal, so it is re-presented on every press.
            if ($announce)
                $announce(
                    'ignored',
                    $locales.getLanguages()[0],
                    $locales.getPrimaryPlainText(
                        (l) => l.ui.feedback.searchNoMatches,
                    ),
                );
            return true;
        }
        const position = $caret.isPosition() ? $caret.position : undefined;
        const next =
            (position !== undefined
                ? matches.find((match) => match.start > position)
                : undefined) ?? matches[0];
        if (next === undefined) return true;
        // Focus is in the search field; the cause lets the match be spoken.
        pendingCaretCause = 'search';
        caret.set($caret.withPosition(next.start));
        announceSearchMatch(matches, next);
        return true;
    }

    // Replace every search match with the given replacement text, as a single
    // source edit. Afterward there are typically no matches left, so the search
    // highlights and the replace UI disappear on their own.
    function replace(replacement: string) {
        const matches = searchMatches;
        if (matches.length === 0) return;
        // Splice the replacement into each match range (grapheme coordinates).
        // Matches are non-overlapping and in document order.
        const code = source.code;
        let newCode = '';
        let cursor = 0;
        for (const match of matches) {
            newCode += code.substring(cursor, match.start).toString();
            newCode += replacement;
            cursor = match.end;
        }
        newCode += code.substring(cursor).toString();

        const newSource = source.reparse(newCode);
        // Place the caret just after the first replacement. `matches` was just
        // checked non-empty.
        const newPosition =
            must(matches[0], 'a first match').start +
            new UnicodeString(replacement).getLength();
        handleEdit(
            [newSource, $caret.withSource(newSource).withPosition(newPosition)],
            IdleKind.Typed,
            true,
            { kind: 'replace', count: matches.length, text: replacement },
        );
    }

    function handleMenuItem(
        selection: Edit | RevisionSet | undefined,
        revision?: Revision,
    ): boolean {
        if (menu) {
            if (selection === undefined) {
                menu = menu.back();
            } else if (selection instanceof RevisionSet) {
                const newIndex = menu.getOrganization().indexOf(selection);
                menu = menu.withSelection([newIndex, 0]);
                return false;
            } else {
                // The menu's revisions were computed (and blocks-mode filtered) against the
                // project at open time; if a revision arrived since (e.g. a temporal stream
                // tick), the edit's source is stale, so close instead of applying — the same
                // staleness guard the drop path uses.
                if (!project.getSources().includes(menu.getSource())) {
                    hideMenu();
                    return false;
                }
                // Menu commands are discrete user actions — clear any defer
                // flag left set by a prior held-key flurry so consumers
                // (description block, editors store, announcer) update on
                // this edit instead of waiting for the 1s idle timeout.
                deferDisplayUpdate = false;
                // Focus is on the menu item, outside this editor, when the
                // caret moves; the cause is what lets the move be spoken.
                pendingCaretCause = 'menu';
                menuChosen = true;
                handleEdit(
                    selection,
                    IdleKind.Typed,
                    true,
                    revision === undefined
                        ? undefined
                        : { kind: 'menu', revision },
                );
                return true;
            }
        }
        return false;
    }

    // Defense-in-depth for the code view's render: if a per-node view throws
    // during a flush (e.g. a mid-edit inconsistency the guards don't cover), a
    // boundary around RootView contains it instead of collapsing the whole
    // editor. The textarea/caret/commands live outside the boundary, so typing
    // keeps editing the model and the next edit self-heals via the effect below.
    /** How many times the code view's render boundary has failed on the current
     *  source; caps automatic retries so a deterministic crash can't loop. Plain
     *  (non-$state) variables so mutating them during error handling doesn't
     *  schedule reactivity; the healing effect keys off `source` alone. */
    let renderFailures = 0;
    /** A boundary reset waiting for the next edit, once immediate retries are spent. */
    let pendingBoundaryReset: (() => void) | undefined = undefined;
    $effect(() => {
        // A new source means whatever mid-flush inconsistency crashed the last
        // render is gone, so retry with a fresh budget.
        source;
        renderFailures = 0;
        if (pendingBoundaryReset !== undefined) {
            const reset = pendingBoundaryReset;
            pendingBoundaryReset = undefined;
            reset();
        }
    });

    /**
     * @param focusAfter: True if the editor should claim focus after performing this edit.
     *      For all actions that come from the editor, it should.
     *      But there are other things that edit, and they may not want the editor grabbing focus.
     **/
    async function handleEdit(
        edit: Edit | ProjectRevision | LocaleTextAccessor,
        idle: IdleKind,
        focusAfter: boolean,
        /** What caused the edit, for the `edit` announcement; 'announced' when
         *  the cause already spoke for itself (see causeOf). */
        cause: EditCause | 'announced' | undefined = undefined,
    ) {
        // Received a reason to ignore the edit? Set ignored.
        if (typeof edit === 'function') {
            setIgnored(edit);
            return;
        }

        // Clear any existing large deletion or paste-rejection notification since a new edit has started
        notify?.clear(LargeDeletionNotification);
        notify?.clear(PasteFeedbackNotification);
        const previousSource = source;

        const navigation = edit instanceof Caret;

        // Get the new caret and source to display.
        let newCaret = navigation ? edit : edit[1];
        const newSource = navigation ? undefined : edit[0];

        // Editing a folded node that's currently selected expands it permanently,
        // so the change the creator is making is actually visible.
        if (newSource !== undefined && $caret.position instanceof Node) {
            const selected = $caret.position;
            if (get(folded).has(selected))
                folded.update((set) => {
                    const next = new Set(set);
                    next.delete(selected);
                    return next;
                });
        }

        // Deleting folded content: if a deletion removes any of a folded node's
        // HIDDEN tokens, unfold that node so it's visible what's being deleted.
        // The deleted range [delStart, delEnd) is in the OLD source, where the
        // folded set's nodes and getTokenViews still live (the DOM hasn't
        // re-rendered yet), so the ids line up.
        if (
            newSource !== undefined &&
            !(newSource instanceof Project) &&
            typeof newCaret.position === 'number' &&
            get(folded).size > 0
        ) {
            const removed =
                source.getCode().getLength() - newSource.getCode().getLength();
            if (removed > 0) {
                const delStart = newCaret.position;
                const delEnd = delStart + removed;
                const rendered = renderedTokenIds(getTokenViews);
                folded.update((set) => {
                    let changed = false;
                    const next = new Set(set);
                    for (const node of set) {
                        const deletesHidden = node.leaves().some((leaf) => {
                            if (!(leaf instanceof Token)) return false;
                            const s = source.getTokenTextPosition(leaf);
                            const e = source.getTokenLastPosition(leaf);
                            return (
                                s !== undefined &&
                                e !== undefined &&
                                s < delEnd &&
                                e > delStart &&
                                !rendered.has(leaf.id)
                            );
                        });
                        if (deletesHidden) {
                            next.delete(node);
                            changed = true;
                        }
                    }
                    return changed ? next : set;
                });
            }
        }

        // Say what a deletion removed. The caret announcement that follows says
        // only where the caret ended up, so without this a screen reader user
        // can't tell what — or how much — just disappeared. A single character
        // goes through the echo lane (standard screen-reader delete behavior,
        // and it keeps up with a held key); anything larger is a discrete
        // result, announced once.
        if (
            newSource !== undefined &&
            !(newSource instanceof Project) &&
            typeof newCaret.position === 'number' &&
            cause === undefined &&
            $announce
        ) {
            const removed =
                previousSource.getCode().getLength() -
                newSource.getCode().getLength();
            if (removed > 0) {
                const deleted = previousSource
                    .getCode()
                    .substring(newCaret.position, newCaret.position + removed)
                    .toString();
                if (removed === 1) {
                    // A native single-character delete (skipNextInput set) is
                    // echoed by the platform from the mirrored textarea;
                    // announcing it here too would say it twice. This branch
                    // remains for deletions that can't route natively, like a
                    // single-character node selection.
                    if (!skipNextInput)
                        $announce(
                            'type',
                            $locales.getLanguages()[0],
                            spokenEchoFor(deleted),
                        );
                } else
                    $announce(
                        'edit',
                        $locales.getLanguages()[0],
                        $locales
                            .concretize((l) => l.ui.feedback.deleted, {
                                text:
                                    deleted.trim().length === 0
                                        ? removed
                                        : markLanguage(
                                              deleted,
                                              $caret.getLanguage(),
                                          ),
                            })
                            .toText(),
                    );
            }
        }

        // A pure navigation move (arrow/click, no source change) needs none of
        // the idle machinery: it makes no edit, so there's nothing to re-analyze
        // and no display update to defer. Flipping keyboardEditIdle Idle→Typed→Idle
        // for it would slip past every Typing-keyed guard and re-fire the conflicts
        // republish, the editors-store publish, and the announcer 2-3× per move.
        // We skip it ONLY for the non-deferred single move; a held-arrow flurry
        // (deferDisplayUpdate) still relies on the Idle transition to flush its
        // deferred displayedCaret/editors publish, and real edits still debounce.
        const skipIdle = navigation && !deferDisplayUpdate;
        if (!skipIdle) {
            // Always reset the 1s idle timer, even when the store value isn't
            // changing — the timer is what debounces "is the user still typing?".
            if (resetKeyboardIdle) resetKeyboardIdle();
            // Only fire the keyboardEditIdle store on actual transitions. Hitting
            // .set() with the same value still notifies every subscriber and
            // produces a fanout cascade across the project per keystroke.
            if (keyboardEditIdle && get(keyboardEditIdle) !== idle)
                keyboardEditIdle.set(idle);
        }

        // Update the caret and project. A read-only editor whose read-only-ness is
        // mode-based (step/play) implicitly switches to edit mode when an edit is
        // attempted — wanting to edit *is* the request to edit.
        if (newSource) {
            const revised =
                newSource instanceof Project
                    ? newSource
                    : project
                          .withSource(source, newSource)
                          .withCaret(
                              newSource,
                              newCaret.position,
                              newCaret.anchor,
                          );
            // An edit that makes the project too large is refused by the
            // database. Say so, and leave the caret where it is: moving it
            // onto code that was never kept made the typing vanish silently.
            if (revised.getSourceByteSize() > MAX_PROJECT_BYTE_SIZE)
                setIgnored((l) => l.ui.banner.saveTooLarge);
            else if (editable || (requestEditable?.() ?? false)) {
                // What the code was, for hearing what the edit changed: taken
                // now, not after the project this is shown from has moved on.
                const before = { project, source };
                Projects.reviseProject(revised);
                caret.set(
                    newSource instanceof Project
                        ? newCaret
                        : newCaret.withSource(newSource),
                );
                resetIgnored(true);
                if ($blocks && newSource instanceof Source)
                    soundChange(before, revised, newSource, newCaret);
                // Say what the edit did, beyond where the caret landed.
                if (
                    typeof cause === 'object' &&
                    newSource instanceof Source &&
                    $announce
                ) {
                    const said = describeEdit(
                        previousSource,
                        newSource,
                        newCaret,
                        cause,
                        $locales,
                        project
                            .withSource(source, newSource)
                            .getContext(newSource),
                        $announcementVerbosity,
                    );
                    if (said !== undefined)
                        $announce('edit', $locales.getLanguages()[0], said);
                }
            } else setIgnored((l) => l.ui.source.cursor.ignored.readOnly);
        } else {
            // Remove the addition, since the caret moved since being added.
            caret.set(newCaret.withoutAddition());
            resetIgnored(true);
        }

        // After processing the edit, if it was a deletion, check if a large deletion occurred
        if (
            newSource &&
            'getCode' in newSource &&
            previousSource.getCode().getLength() -
                newSource.getCode().getLength() >=
                40
        ) {
            notify?.set({
                id: LargeDeletionNotification,
                content: { path: (l) => l.ui.source.cursor.largeDelete },
                variant: 'info',
            });
        }

        // After everything is updated, if we were asked to focus the editor, focus it.
        await tick();
        if (focusAfter) grabFocus('Focusing editor after edit');
    }

    /** In blocks, let a creator hear a note they just chose. The player is
     *  loaded only for an edit inside a track. Undo, and anyone else's edits,
     *  don't come through here, so they are silent. */
    function soundChange(
        before: { project: Project; source: Source },
        revised: Project,
        edited: Source,
        at: Caret,
    ) {
        if (evaluator.isPlaying() || $musicVolume === 0) return;
        const place =
            at.position instanceof Node
                ? at.position
                : typeof at.position === 'number'
                  ? (edited.getTokenAt(at.position - 1, false) ??
                    edited.getTokenAt(at.position, false))
                  : undefined;
        if (place === undefined) return;
        const context = revised.getContext(edited);
        const inTrack = edited.root
            .getAncestors(place)
            .some(
                (node) =>
                    node instanceof Evaluate &&
                    node.getFunction(context) === revised.shares.output.Track,
            );
        if (!inTrack) return;
        const volume = $musicVolume;
        import('#output/Music/changePlayer.ts')
            .then(({ default: play }) =>
                play(
                    before,
                    { project: revised, source: edited },
                    place,
                    volume,
                    evaluator,
                ),
            )
            // Offline, with the player never fetched: the edit stands, unheard.
            .catch(() => undefined);
    }

    function grabFocus(message: string) {
        if (input) setKeyboardFocus(input, message);
    }

    /** True if the last symbol was a dead key*/
    let keyWasDead = false;
    let replacePreviousWithNext = false;
    let composing = $state(false);
    let composingJustEnded = false;
    /** If the shift key is pressed in text mode, entering selecting mode */
    let selectingWithShift = $state(false);

    /** True if a symbol was inserted using the insert symbol command, so we can undo it if composition starts. */
    let insertedSymbol = false;

    /** True when the keydown command already applied the edit that the browser
     *  is about to make natively in the mirrored textarea, so the input event
     *  must not apply it again. We skip preventDefault on echo-bearing keys
     *  (typing, Enter, simple Backspace/Delete) so the browser really edits
     *  the field — that native edit is what makes a screen reader echo the
     *  character without the live region's alert chime (#1248). */
    let skipNextInput = false;

    /**
     * Mirror the source and caret into the hidden textarea, so the platform
     * has a real text field to echo from (#1248). Value is written only when
     * it differs — after a defaulted-through keystroke the browser's own edit
     * has usually already converged, and rewriting a focused field risks
     * screen-reader noise. Suspended while composing: composition runs in an
     * emptied field (see handleCompositionStart), and rewriting mid-composition
     * would destroy the candidate text.
     */
    function syncMirror(current: Caret) {
        // While a native edit is in flight (keydown ran, the browser's default
        // action hasn't), writing the field would make the default action
        // apply on top of the rewrite — doubling an insert, or deleting the
        // wrong character. Effects flush on microtasks, which CAN run in that
        // window. The input event clears the flag and syncs.
        if (input === null || composing || skipNextInput) return;
        // The value and the grapheme→UTF-16 selection mapping are shared with the
        // markup editor's mirror; see caretFieldSelection for why the conversion
        // is load-bearing (#1329).
        const { text, low, high } = caretFieldSelection(current);
        if (input.value !== text) input.value = text;
        // iOS draws a focused field's selection as native UI — a grey band and
        // round drag handles — painted above the page, which `opacity: 0` doesn't
        // suppress. The mirror lays the source out as plain wrapped text, so that
        // UI lands near, but not on, the node the editor has outlined. Collapse
        // the range on a touch-primary device: the caret and the native typing
        // echo are unaffected (they follow the value and the caret), and only the
        // selection bounds VoiceOver could derive from a range are lost there.
        const to = canHoverTips() ? high : low;
        if (input.selectionStart !== low || input.selectionEnd !== to)
            input.setSelectionRange(low, to);
    }

    // Keep the mirror in sync with every model change. Handlers whose native
    // field edit produced NO model change (rejected edits, unhandled input
    // types) call syncMirror directly, since this effect has nothing to react
    // to in that case.
    $effect(() => {
        const current = $caret;
        // React to composition ending, so the mirror is restored after the
        // composed text is applied.
        void composing;
        void input;
        untrack(() => syncMirror(current));
    });

    function handleTextInput(event: Event) {
        // Not all platforms send composition end events, so if we think we're composing,
        // but receive an event that indicates we are not, end composition.
        if (composing && event instanceof InputEvent && !event.isComposing)
            handleCompositionEnd();

        // The keydown command already applied this edit to the source; the
        // browser's native edit of the mirrored field was allowed through only
        // so the platform echoes the character (#1248). Applying it again here
        // would double it; the mirror effect reconciles any divergence.
        if (skipNextInput) {
            skipNextInput = false;
            // Usually the browser's edit converged with the model's and this
            // is a no-op; when an effect flush raced the default action, this
            // repairs the divergence.
            syncMirror($caret);
            return;
        }

        // Blocks mode? Typing still reaches Caret.insert via the keydown command path; what
        // it doesn't go through is this mirrored-textarea input event, and paste is handled by
        // handlePaste directly. Revert whatever landed in the mirror.
        if ($blocks) {
            syncMirror($caret);
            return;
        }

        // Composition builds candidate text in the field; handleCompositionEnd
        // reads and applies it. The mirror effect must not run here either
        // (it's gated on `composing`).
        if (composing) return;

        // The character typed, from the event itself. The field's value is the
        // mirrored source, so the old "last grapheme of the value" would read
        // whatever precedes the caret, not what was typed. Line breaks carry
        // null data by spec, so name them explicitly — Shift+Enter matches no
        // command and has always inserted its newline through this path. Any
        // other data-less input (e.g. a soft-keyboard delete, which arrives as
        // a command keydown on every supported platform) made no model change,
        // so put the mirror back.
        const data =
            event instanceof InputEvent
                ? (event.data ??
                  (event.inputType === 'insertLineBreak' ? '\n' : null))
                : null;
        if (data === null || data.length === 0) {
            syncMirror($caret);
            return;
        }

        // Text input is treated as a flurry: every typed character calls
        // handleEdit which would otherwise update displayedCaret + publish
        // editors + run the announcer per character. Defer all of those
        // until the 1s idle timer fires (or some other discrete action
        // resets the flag).
        deferDisplayUpdate = true;

        resetIgnored(true);

        let edit: Edit | ProjectRevision | LocaleTextAccessor | undefined;

        // Take the last grapheme entered, as before: dead-key sequences can
        // deliver a diacritic plus its base in one event.
        const value = new UnicodeString(data);
        const char = value
            .substring(value.getLength() - 1, value.getLength())
            .toString();

        let newCaret = $caret;
        let newSource: Source | undefined = source;

        // First, delete any selected node — or the whole run, when several are
        // selected; deleteNode would take only the focus.
        if (newCaret.isRangeOfNodes()) {
            const edit = newCaret.delete(project, false, $blocks);
            if (Array.isArray(edit) && edit[0] instanceof Source) {
                newSource = edit[0];
                newCaret = edit[1];
            } else if (typeof edit === 'function') setIgnored(edit);
        } else if (newCaret.position instanceof Node) {
            const edit = newCaret.deleteNode(
                newCaret.position,
                $blocks,
                project,
            );
            if (Array.isArray(edit)) {
                newSource = edit[0];
                newCaret = edit[1];
            } else setIgnored(edit);
        }

        // If the last key pressed was a deadkey, capture it from the input.
        if (typeof newCaret.position === 'number') {
            // Did we decide to replace the previous character typed with the next one? Do that.
            if (replacePreviousWithNext) {
                replacePreviousWithNext = false;

                newSource = newSource.withPreviousGraphemeReplaced(
                    char,
                    newCaret.position,
                );
                if (newSource) {
                    edit = [
                        newSource,
                        new Caret(
                            newSource,
                            newCaret.position,
                            undefined,
                            newSource.getTokenAt(newCaret.position),
                        ),
                    ];
                } else edit = undefined;
            }
            // Otherwise, just insert the grapheme.
            else {
                // Insert the character that was added last.
                edit = newCaret.insert(char, $blocks, project, !keyWasDead);

                // If the key was a dead key, the next time a key is pressed, replace the diacritic that was
                // inserted with the replacement symbol typed.
                if (keyWasDead) replacePreviousWithNext = true;
            }
        }

        // Did we make an update? If not, the browser still edited the mirror,
        // so put it back to match the unchanged model.
        if (edit instanceof Caret || Array.isArray(edit))
            handleEdit(edit, IdleKind.Typing, true);
        else {
            if (edit !== undefined) setIgnored(edit);
            syncMirror($caret);
        }
    }

    function handleKeyDown(event: KeyboardEvent) {
        // Some platforms (e.g. the Windows emoji picker) drop the compositionend
        // event, leaving us stuck composing; a keydown that is not part of a
        // composition is our cue to recover and commit. We must exclude IME
        // composition keys, though — on macOS Chrome with 2-Set Korean,
        // event.isComposing is intermittently false on syllable boundaries, and
        // ending composition there fragments the word (#1054).
        if (composing && !isComposingKeyDown(event)) handleCompositionEnd();

        // A stale in-flight flag means the last defaulted-through keystroke
        // produced no input event (e.g. the field had nothing to delete);
        // recover so it can't swallow this keystroke's input event, and let
        // the suspended mirror catch up.
        if (skipNextInput) {
            skipNextInput = false;
            syncMirror($caret);
        }

        // Ignore key down events that come just after composing. They're usually part of selecting the phrase in Safari.
        if (composingJustEnded) {
            composingJustEnded = false;
            return;
        }
        // If we're in the middle of composing, ignore the key events.
        if (composing || event.isComposing) return;
        if (editor === null) return;

        // A live menu takes the keys that move its selection and choose.
        if (handleLiveMenuKey(event)) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }

        // Assume we'll handle it.
        resetIgnored(true);

        // If it was a dead key, don't handle it as a command, just remember that it was
        // a dead key, then let the input event above insert it.
        keyWasDead = event.key === 'Dead';
        if (keyWasDead) {
            return;
        }

        // An IME composition key (keyCode 229) that arrives while we're not yet
        // composing is the start of a composition (e.g. the first jamo of a Korean
        // syllable). The browser drives it through composition events, so don't run
        // it as an editor command — doing so inserts a raw pre-composition character
        // (a stray leading ㅇ before the composed syllable) that the composition then
        // duplicates (#1054).
        if (isComposingKeyDown(event)) return;

        // Are we to replace the prior symbol with the next? Don't handle it as a command,
        // just let the character with diacritic remark be typed, and handle it in the input handler above.
        if (replacePreviousWithNext) return;

        // Ctrl/Cmd+V handling. If a copy from inside the app is still fresh,
        // paste from the in-app clipboard directly and skip the native paste
        // event — this avoids per-paste clipboard scanning that some browsers
        // (notably Edge on managed Windows) do, which can freeze the page for
        // a second or two. If the in-app clipboard is stale, fall through to
        // the textarea's native paste event so cross-app paste still works.
        // We don't use the PASTE command for the cross-app case because it
        // calls navigator.clipboard.read(), which prompts for clipboard-read
        // permission on each invocation in Edge.
        if (
            (event.ctrlKey || event.metaKey) &&
            !event.shiftKey &&
            !event.altKey &&
            (event.code === 'KeyV' || event.key === 'v' || event.key === 'V')
        ) {
            const internal = getInternalClipboard();
            if (internal === undefined) return;

            event.preventDefault();
            event.stopPropagation();
            // The in-app clipboard only ever holds text copied from within
            // Wordplay, so paste it verbatim — never reinterpret our own code
            // as foreign data (e.g. CSV).
            pasteWithFeedback(internal);
            return;
        }

        // Tab handling depends on the tab-inserts-tab setting. We handle it here
        // rather than as a Command because a Command always consumes the
        // keystroke, which would break the case where Tab must keep its default
        // focus switch. Shift+Tab is left alone so reverse focus navigation
        // always works.
        if (event.key === 'Tab' && !event.shiftKey) {
            const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
            if ($insertTab) {
                // Setting on: plain Tab inserts a tab. Shift+Tab is what leaves
                // the editor — it is never touched above — since every forward
                // Tab chord belongs to an OS or the browser: Ctrl+Alt+Tab is
                // Windows' persistent task switcher, Alt+Tab is the OS, and
                // Ctrl+Tab and Ctrl+Shift+Tab are the browser's.
                if (plain && $caret) {
                    // Echo the tab by name via the live region: Tab can't
                    // default through to the textarea (its default is a focus
                    // move), so this is one of the few echoes that can't be
                    // native. The type lane is paced, so no chime.
                    if ($announce)
                        $announce(
                            'type',
                            $locales.getLanguages()[0],
                            echoTextFor('\t'),
                        );
                    handleEdit(
                        $caret.insert('\t', $blocks, project),
                        IdleKind.Typed,
                        true,
                    );
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
            } else if (plain) {
                // Setting off: plain Tab keeps its default focus switch; explain
                // how to insert a tab instead, auto-dismissing the notice after a
                // few seconds. Don't preventDefault, so focus still moves.
                notify?.set({
                    id: TabNotification,
                    content: {
                        markup: $locales.concretize(
                            (l) => l.ui.source.cursor.tab,
                        ),
                    },
                    variant: 'info',
                });
                clearTimeout(tabNoticeTimeout);
                tabNoticeTimeout = setTimeout(
                    () => notify?.clear(TabNotification),
                    6000,
                );
                return;
            }
        }

        // Would this keystroke's browser default be the same edit the command
        // is about to make? If so we let it through to the mirrored textarea,
        // because that native edit is what makes a screen reader echo the
        // character — chime-free, unlike the assertive live region (#1248).
        // Computed BEFORE dispatch: the command's execution announces deletions
        // via handleEdit, which consults this flag to avoid a double echo.
        // Plain typed characters (any key of length 1 without a chord;
        // shift is allowed — that's how uppercase is typed), Enter inserting a
        // newline, and single-character Backspace/Delete at a plain position.
        // Node and range operations keep preventDefault: the command does more
        // than the naive field edit, and their feedback is already paced.
        skipNextInput = shouldEchoNatively(
            event,
            typeof $caret.position === 'number',
        );

        const [command, result] = handleKeyCommand(event, {
            caret: $caret,
            project,
            editor: true,
            evaluator,
            dragging: $dragged !== undefined,
            database: DB,
            toggleMenu,
            toggleSearch,
            nextSearchMatch: goToNextMatch,
            foldAll,
            unfoldAll,
            canFoldAll: () => canFoldAllValue,
            canUnfoldAll: () => canUnfoldAllValue,
            folded: get(effectiveFolded),
            blocks: $blocks,
            locales: $locales,
            view: editor,
            getTokenViews,
            clearLargeDeletionNotification: () =>
                notify?.clear(LargeDeletionNotification),
            notify,
            zoom,
            writingLayout,
            setZoom,
            getMode: projectCommandContext?.context.getMode,
            setMode: projectCommandContext?.context.setMode,
            // Forwarded so the shortcut-help chord resolves here rather than
            // declining, which made the editor announce it as unhandled before
            // the event bubbled to the window handler that could answer it.
            help: projectCommandContext?.context.help,
        });

        // Don't insert symbols if composing.
        insertedSymbol = command === InsertSymbol;

        // Native echo is only valid when the matched command actually performs
        // the naive text edit — exactly the `typing` commands (InsertSymbol,
        // InsertLine, Backspace, Delete). Anything else keeps preventDefault.
        if (command?.typing !== true) skipNextInput = false;

        // Defer the displayed-caret description update for rapid input —
        // a held key auto-repeating, OR a typing-kind command (e.g.,
        // InsertSymbol when the user is typing characters). Discrete
        // commands like Escape, a single arrow press, or a menu shortcut
        // fall through with deferDisplayUpdate=false and update the
        // description immediately.
        //
        // Cursor-movement commands are exempt even when held: navigation's whole
        // point is seeing where the caret/selection landed, so deferring (which
        // empties caretHighlights and freezes displayedCaret) would hide the
        // selection until release. The block selection is a cheap CSS outline and
        // caret movement makes no source edit, so keeping it live is affordable;
        // typing and held edits (e.g. Backspace) still defer to skip re-analysis.
        deferDisplayUpdate =
            (event.repeat || command?.typing === true) &&
            command?.category !== Category.Cursor;

        // If it produced a new caret and optionally a new project, update the stores.
        const idle =
            command?.typing === true ? IdleKind.Typing : IdleKind.Typed;

        if (typeof result === 'function') {
            setIgnored(result);

            // The edit was rejected, so there is nothing to echo: keep the
            // default prevented (no input event will come, so clear the flag).
            skipNextInput = false;

            // Consume the event so that nothing else handles it.
            event.preventDefault();
            event.stopPropagation();

            return;
        } else if (result !== false) {
            // Say what the command did, for commands whose effect a screen
            // reader wouldn't otherwise convey (see Command.feedback). Edits
            // and caret moves announce themselves; this covers the rest.
            const cause = causeOf(command, announceCommand(command));
            if (result instanceof Promise) {
                // Async commands (paste awaiting the clipboard permission prompt)
                // build their edit from the source captured at dispatch; if an
                // edit landed while awaiting, applying the stale result would
                // silently revert it, so drop it with feedback. Compare source
                // (not caret) identity so pure caret moves during the prompt
                // still let the paste land at the captured position.
                const dispatchSource = $caret.source;
                result.then((edit) => {
                    if (typeof edit === 'function') setIgnored(edit);
                    else if (edit !== true) {
                        if ($caret.source !== dispatchSource)
                            setIgnored(
                                (l) => l.ui.source.cursor.ignored.noInsert,
                            );
                        else handleEdit(edit, idle, true, cause);
                    }
                });
            } else if (result !== undefined && result !== true) {
                // Reset the visual goal column unless this was a vertical move,
                // so left/right/home/end (etc.) update it. See resetVisualColumnAfter.
                handleEdit(
                    resetVisualColumnAfter(command, result),
                    idle,
                    true,
                    cause,
                );
            }

            // Consume the event so that nothing else handles it — EXCEPT the
            // browser's default action for echo-bearing keystrokes, which is
            // allowed to edit the mirrored textarea so the platform echoes the
            // character natively (#1248). The model edit above already
            // happened; handleTextInput skips the resulting input event.
            if (!skipNextInput) event.preventDefault();
            event.stopPropagation();
            return;
        }
        // Give feedback that we didn't execute a command if it's not a modifier key.
        // The reason matters: an unexplained shake is silent to a screen reader.
        else if (!/^(Shift|Control|Alt|Meta|Tab)$/.test(event.key)) {
            // No command ran, so the input event (if any) must handle this
            // keystroke itself — the alt-combo/dead-key path.
            skipNextInput = false;
            setIgnored((l) => l.ui.source.cursor.ignored.unhandled);
            return;
        }
        // Return undefined and let the event bubble.
    }

    /** KEEP IN SYNC with MarkupEditor.svelte's composition handlers, which run the
     *  same lifecycle over prose; see the note there for what is shared instead
     *  and why the rest isn't. `ime-composition.spec.ts` covers both. */
    function handleCompositionStart() {
        composing = true;

        // Empty the mirrored field for the duration of the composition:
        // compositionstart fires before any candidate text is inserted, so
        // composition proceeds in an empty field exactly as it did before the
        // field mirrored the source. That keeps handleCompositionEnd's
        // "input.value is the composed text" contract (and the visible
        // composing field showing only candidates, #1054) intact; the mirror
        // is restored by the sync effect when composing ends.
        if (input) input.value = '';

        if (insertedSymbol) Projects.undoRedo(evaluator.project.getID(), -1);
    }

    function handleCompositionEnd() {
        composing = false;
        /** We have to remember this because safari sends key down events that were part of the composition. */
        composingJustEnded = true;

        if (input) {
            // Insert the symbols that were composed.
            const edit = $caret.insert(
                input.value,
                $blocks,
                project,
                !keyWasDead,
            );
            if (typeof edit === 'function') setIgnored(edit);
            else handleEdit(edit, IdleKind.Typing, true);
            input.value = '';
        }
    }

    /**
     * A native (cross-app) paste. The pasted text comes from the event's
     * clipboardData — the field's value is the mirrored source, so it can no
     * longer double as the paste buffer — and the default action is prevented
     * to keep the mirror clean. Reproduces the old input-event paste behavior:
     * blocks mode routes through pasteWithFeedback, text mode deletes any
     * selected node and inserts the text verbatim.
     */
    function handlePaste(event: ClipboardEvent) {
        event.preventDefault();
        const text = event.clipboardData?.getData('text/plain') ?? '';
        if (text.length === 0) return;

        if ($blocks) {
            pasteWithFeedback(text);
            return;
        }

        resetIgnored(true);

        let newCaret = $caret;

        // First, delete any selected node, as typing over a selection does — or
        // the whole run, when several are selected.
        if (newCaret.isRangeOfNodes()) {
            const edit = newCaret.delete(project, false, $blocks);
            if (Array.isArray(edit) && edit[0] instanceof Source)
                newCaret = edit[1];
            else {
                if (typeof edit === 'function') setIgnored(edit);
                return;
            }
        } else if (newCaret.position instanceof Node) {
            const edit = newCaret.deleteNode(
                newCaret.position,
                $blocks,
                project,
            );
            if (Array.isArray(edit)) newCaret = edit[1];
            else {
                setIgnored(edit);
                return;
            }
        }

        const edit = newCaret.insert(text, $blocks, project);
        if (edit instanceof Caret || Array.isArray(edit))
            handleEdit(edit, IdleKind.Typing, true);
        else if (edit !== undefined) setIgnored(edit);
    }

    function getInputID() {
        return `${source.getNames()[0]}-input`;
    }

    // When the project changes, reset the restored position
    $effect(() => {
        if (project) restoredPosition = undefined;
    });

    // When the project is undone or redone, if we haven't restored the position, restore it, then remember the restored position.
    $effect(() => {
        if (
            Projects.getHistory(project.getID())?.wasRestored() &&
            untrack(() => restoredPosition === undefined)
        ) {
            const position = project.getCaretPosition(source);
            if (position !== undefined && position !== restoredPosition) {
                restoredPosition = position;
                // An undo from the toolbar leaves focus on its button.
                pendingCaretCause = 'restore';
                // Without the addition: it is the node the last edit added,
                // which the description names before anything else, and after
                // a restore that node is from a version that is gone — every
                // undo of `111` ended "number 111".
                caret.set($caret.withPosition(position).withoutAddition());
            }
            // No stored position to return to: the caret stays, so nothing
            // would trigger the announcement. Say the restore here.
            else
                untrack(() => {
                    pendingCaretCause = 'restore';
                    speakCaret();
                });
        }
    });

    let context = $derived(project.getContext(source));
    let caretExpressionType = $derived(
        $caret.position instanceof Expression
            ? $caret.position.getType(context).simplify(context)
            : undefined,
    );

    // A caret snapshot used by the caret-description block. We want immediate
    // feedback for discrete actions (single arrow press, click, menu command,
    // Escape) but not for rapid input (held arrow keys auto-repeating, fast
    // text typing). `deferDisplayUpdate` is set true by the rapid input paths
    // (handleKeyDown when event.repeat is true; handleTextInput) and false by
    // discrete paths. The effect updates displayedCaret on every caret change
    // unless deferred; even when deferred, it'll catch up when keyboardEditIdle
    // returns to Idle.
    let deferDisplayUpdate = $state(false);
    let displayedCaret = $state<Caret>(untrack(() => $caret));
    $effect(() => {
        $caret; // track caret moves so non-deferred updates publish immediately
        if (
            $keyboardEditIdle === IdleKind.Idle ||
            !untrack(() => deferDisplayUpdate)
        )
            displayedCaret = untrack(() => $caret);
    });
    let displayedCaretExpressionType = $derived(
        displayedCaret.position instanceof Expression
            ? displayedCaret.position.getType(context).simplify(context)
            : undefined,
    );

    let concepts = $derived(indexContext?.index);

    /** When the current step, step index, or playing state changes, update the evaluation view of the editor.
     *  evalUpdate() bails when playing, so depending on $evaluation directly
     *  (which broadcasts every animation frame) is wasteful. projectStepNode
     *  changes only when stepping advances and stays undefined during play. */
    $effect(() => {
        projectStepNode;
        evalUpdate();
    });

    // Whenever the selected output changes from a source other than the editor, ensure the first selected node is scrolled to.
    $effect(() => {
        if (
            selection !== undefined &&
            selection.hasPaths() &&
            selection.origin !== 'editor'
        ) {
            const node = selection.getOutput(project)[0];
            if (node) {
                tick().then(async () => {
                    let view = getNodeView(node);
                    // Off-window (virtualized): scroll it in, then re-resolve.
                    let scrolledIn = false;
                    if (view === undefined) {
                        scrolledIn = await ensureNodeRendered(node);
                        view = getNodeView(node);
                    }
                    if (view) ensureElementIsVisible(view, !scrolledIn);
                });
            }
        }
    });

    // Keep the project-level editors store in sync with this editor's state.
    // Every CommandButton in the toolbar subscribes to this store and re-runs
    // command.active() (often AST-walking) on each fire, so during a held-key
    // or typing flurry we'd otherwise be doing 20+ reactivity-driven AST
    // queries per character at 30Hz. Defer the publish until the flurry
    // settles — when deferDisplayUpdate clears or $keyboardEditIdle returns
    // to Idle, this effect re-fires and consumers catch up to the latest
    // state.
    $effect(() => {
        // Read all reactive dependencies up front so the effect re-fires on
        // any of them even when we bail below.
        const c = $caret;
        const dc = displayedCaret;
        const inBlocks = $blocks;
        const _project = project;
        const isFocused = focused;
        const z = zoom;
        const defer = deferDisplayUpdate;
        const idle = $keyboardEditIdle;
        // Track fold state so the toolbar's fold/unfold buttons re-evaluate
        // their active state when the user folds or unfolds.
        const canFold = canFoldAllValue;
        const canUnfold = canUnfoldAllValue;

        if (defer && idle !== IdleKind.Idle) return;

        const editorsRef = untrack(() => editors);
        if (editorsRef) {
            const state: EditorState = {
                caret: c,
                displayedCaret: dc,
                edit: handleEdit,
                sourceID: sourceID,
                blocks: inBlocks,
                writingLayout,
                project: _project,
                focused: isFocused,
                toggleMenu,
                appendSlot,
                grabFocus,
                setCaretPosition,
                revealNode,
                refreshHighlights,
                foldAll,
                unfoldAll,
                canFoldAll: () => canFold,
                canUnfoldAll: () => canUnfold,
                zoom: z,
                setZoom,
            };
            untrack(() => {
                const currentEditors = get(editorsRef);
                // Update the editor state in the editors store.
                currentEditors.set(sourceID, state);
                // Update the store with the edited map.
                editorsRef.set(currentEditors);
                // Update the local editor state.
                editContext.set(state);
            });
        }
    });

    // The menu follows the caret: a live one is re-asked while typing extends
    // the name it was opened in, so it narrows as the creator types; any other
    // caret change closes it.
    $effect(() => {
        const current = $caret;
        untrack(() => {
            if (menu === undefined) return;
            if (
                menu.isLive() &&
                liveMenuFollows(
                    menu.getAnchor(),
                    menu.getSource(),
                    current.source,
                    current.position,
                )
            )
                void showMenu(current.position, true);
            else hideMenu();
        });
    });

    // Cache of the inputs to the conflictsOfInterest computation. Caret moves
    // within a single token don't change any of these, so we can bail without
    // re-running the work — which previously did a full source.nodes() walk.
    let prevConflictsKey:
        | {
              project: Project;
              nodeConflicts: Conflict[] | undefined;
              dragged: Node | undefined;
              hoveredAny: Node | undefined;
              caretNode: Node | undefined;
              tokenAtCaret: Token | undefined;
              tokenPrior: Token | undefined;
              atTokenEnd: boolean;
          }
        | undefined;

    /** The node we last told the sidebar to emphasize from the caret, so we only
     * publish on change. */
    let lastEmittedConflictNode: Node | undefined = undefined;
    /**
     * Publish an editor-origin emphasis for the conflict the caret is over (or
     * clear our own emphasis when the caret leaves all conflicts). Reads/writes
     * the store untracked so it never re-triggers the surrounding effect.
     */
    function emitEmphasis(node: Node | undefined) {
        if (emphasizedConflict === undefined) return;
        if (node === lastEmittedConflictNode) return;
        lastEmittedConflictNode = node;
        untrack(() => {
            const current = get(emphasizedConflict);
            if (node !== undefined)
                emphasizedConflict.set({
                    node,
                    origin: 'editor',
                    nonce: (current?.nonce ?? 0) + 1,
                });
            // Only clear our own (editor-origin) emphasis; leave sidebar emphasis alone.
            else if (current?.origin === 'editor')
                emphasizedConflict.set(undefined);
        });
    }

    $effect(() => {
        // The project and source can update at different times, so we only do this if the current source is in the project.
        if (!project.contains(source)) return;

        // Build a cache key from the effect's true inputs. If they're all
        // unchanged, the result is the same as last time and we can skip the
        // entire computation (which is the hot path for arrow-key movement).
        const tokenAtCaret = $caret.isPosition()
            ? source.getTokenAt($caret.position, false)
            : undefined;
        const atTokenEnd = $caret.isPosition() && !!$caret.atTokenEnd();
        const tokenPrior = atTokenEnd ? $caret.tokenPrior : undefined;
        const caretNode =
            $caret.position instanceof Node ? $caret.position : undefined;

        if (
            prevConflictsKey !== undefined &&
            prevConflictsKey.project === project &&
            prevConflictsKey.nodeConflicts === $nodeConflicts &&
            prevConflictsKey.dragged === $dragged &&
            prevConflictsKey.hoveredAny === $hoveredAny &&
            prevConflictsKey.caretNode === caretNode &&
            prevConflictsKey.tokenAtCaret === tokenAtCaret &&
            prevConflictsKey.tokenPrior === tokenPrior &&
            prevConflictsKey.atTokenEnd === atTokenEnd
        )
            return;

        prevConflictsKey = {
            project,
            nodeConflicts: $nodeConflicts,
            // The run's first node identifies the drag; the array around it is
            // rebuilt on every pointer move and would key nothing.
            dragged: $dragged?.[0],
            hoveredAny: $hoveredAny,
            caretNode,
            tokenAtCaret,
            tokenPrior,
            atTokenEnd,
        };

        let newConflictsOfInterest: Conflict[] = [];

        // If dragging, don't show conlicts.
        if ($dragged !== undefined) {
            untrack(() => updateConflicts?.(source, newConflictsOfInterest));
            conflictsOfInterest = newConflictsOfInterest;
            return;
        }

        // If there are any conflicts in the project...
        if ($nodeConflicts !== undefined && $nodeConflicts.length > 0) {
            let conflictSelection: Node | undefined = undefined;

            // Is the mouse hovering over one? Get the node at the mouse, including tokens
            // and see if it, or any of its parents, are involved in node conflicts.
            const conflictedHover =
                $hoveredAny === undefined
                    ? undefined
                    : (
                          project
                              .getRoot($hoveredAny)
                              ?.getSelfAndAncestors($hoveredAny) ?? []
                      ).find((node) => project.nodeInvolvedInConflicts(node));
            if (conflictedHover) conflictSelection = conflictedHover;

            // If not, is there a node selected?
            if (
                conflictSelection === undefined &&
                caretNode !== undefined &&
                project.nodeInvolvedInConflicts(caretNode)
            )
                conflictSelection = caretNode;

            // If not, what is the "nearest" conflicted node at the caret position?
            if (conflictSelection === undefined) {
                if ($caret.isPosition()) {
                    // 1) Find any conflicted node whose first position is at the caret.
                    //    Iterate the conflicted-nodes map directly instead of walking
                    //    every node in the source.
                    for (const node of (
                        project.getConflictedNodes() ?? new Map()
                    ).keys()) {
                        if (
                            source.has(node) &&
                            source.getNodeFirstPosition(node) ===
                                $caret.position
                        ) {
                            conflictSelection = node;
                            break;
                        }
                    }
                    // 2) Else: walk ancestors of the token at/just-before the caret
                    //    looking for a conflicted ancestor.
                    if (conflictSelection === undefined) {
                        for (const token of [tokenAtCaret, tokenPrior]) {
                            if (token === undefined) continue;
                            const ancestors =
                                project
                                    .getRoot(token)
                                    ?.getSelfAndAncestors(token) ?? [];
                            const conflicted = ancestors.find((n) =>
                                project.nodeInvolvedInConflicts(n),
                            );
                            if (conflicted) {
                                conflictSelection = conflicted;
                                break;
                            }
                        }
                    }
                }
                // If there's a node selection, see if it or any of it's ancestors are involved in conflicts
                else if (caretNode !== undefined) {
                    const conflictedAncestor = [
                        caretNode,
                        ...source.root.getAncestors(caretNode),
                    ].find((node) => project.nodeInvolvedInConflicts(node));
                    if (conflictedAncestor)
                        conflictSelection = conflictedAncestor;
                }
            }

            // If we found a selection, get its conflicts.
            if (conflictSelection)
                // Get all conflicts involving the selection
                newConflictsOfInterest = [
                    ...(project.getConflictsInvolvingNode(conflictSelection) ??
                        []),
                    ...$nodeConflicts,
                ]
                    // Eliminate duplicate conflicts
                    .filter(
                        (c1, i1, list) =>
                            !list.some(
                                (c2, i2) => c1 === c2 && i2 > i1 && i1 !== i2,
                            ),
                    );
            // If we didn't find a selection, just get all conflicts in the project.
            else newConflictsOfInterest = $nodeConflicts;

            // Emphasize the conflict the *caret* landed on (not a hover) so the
            // Annotations sidebar wiggles + scrolls to the matching row. Only
            // emit on change to avoid churning the store on every keystroke.
            const caretDerived =
                conflictSelection !== undefined &&
                conflictSelection !== conflictedHover
                    ? conflictSelection
                    : undefined;
            emitEmphasis(caretDerived);
        }
        untrack(() => updateConflicts?.(source, newConflictsOfInterest));

        // Finally, update the conflicts of interest.
        conflictsOfInterest = newConflictsOfInterest;
    });

    /** Announce the caret position to screen readers whenever it changes (see
     *  speakCaret for the rule). Navigation announcements are deferred during
     *  typing flurries because `caret.getDescription()` is expensive and
     *  screen readers can't keep up. */
    $effect(() => {
        if ($announce && $caret) {
            if (deferDisplayUpdate && $keyboardEditIdle !== IdleKind.Idle)
                return;
            untrack(() => speakCaret());
        }
    });

    // When the caret changes, see if it contains output, and if so, select it so the
    // palette appears.
    $effect(() => {
        if (
            SHOW_OUTPUT_IN_PALETTE &&
            selection !== undefined &&
            $caret.position instanceof Evaluate &&
            $caret.position.isOneOf(
                project.getNodeContext($caret.position),
                project.shares.output.Phrase,
                project.shares.output.Group,
                project.shares.output.Stage,
            )
        ) {
            selection.setPaths(project, [$caret.position], 'editor');
        }
    });

    // The evaluator's broadcast() fires on every requestAnimationFrame while a
    // program with temporal streams is playing, which means $evaluation is
    // replaced ~60 times per second. We derive the editor-relevant pieces
    // separately so their values are *stable* during steady-state play
    // (Svelte 5 deriveds only re-trigger downstream when their value changes).
    //
    // stepNode: only meaningful while paused/stepping. During play it stays
    // undefined so the 'evaluating' highlight doesn't flicker every frame.
    let projectStepNode = $derived.by(() => {
        if ($evaluation === undefined || $evaluation.playing) return undefined;
        // Only the debugger annotates the current step: edit mode is for
        // reading and writing the program, not watching its evaluation, so a
        // paused edit shows no evaluating highlight and does no step-following
        // scrolling. (Outside a ProjectView mode is undefined, and a stepped
        // doc example still shows its step.)
        if ($evaluation.mode !== undefined && $evaluation.mode !== 'debug')
            return undefined;
        return $evaluation.evaluator.getStepNode();
    });

    // exceptionNode: returns undefined unless the latest source value is an
    // ExceptionValue, so during normal play the value stays === undefined and
    // downstream consumers don't re-run.
    let projectExceptionNode = $derived.by(() => {
        $evaluation;
        const latest = evaluator.getLatestSourceValue(source);
        return latest instanceof ExceptionValue &&
            latest.step !== undefined &&
            latest.step.node instanceof Node
            ? latest.step.node
            : undefined;
    });

    // Memoize the resolved selected outputs so projectHighlights doesn't see a
    // new array reference on every read of selection.getOutput().
    /** What the selection outline traces: the node a palette editor has
     *  focused when there is one, and otherwise the whole selected output. */
    let selectedOutputs = $derived.by(() => {
        const focus = selection?.getFocus(project);
        return focus !== undefined ? [focus] : selection?.getOutput(project);
    });

    // The project-level slice (conflicts, animating nodes, output, evaluating
    // step) is computed via an effect rather than a $derived so we can clear
    // it as soon as $keyboardEditIdle enters Typing. The previous outlines
    // are stale the moment the first edit lands (the source has changed but
    // project.analyze() is deferred until idle for performance), so we wipe
    // them rather than leave misleading outlines hovering over moved code.
    // They repopulate when the flurry settles and analysis runs.
    let projectHighlights = $state<Highlights>(new Highlights());

    // Editor search state: whether the search field is open, and the current
    // query. Per-editor and ephemeral, so it lives as local state here, bound
    // to the EditorSearch component that renders the toggle and field.
    let searchActive = $state(false);
    let searchQuery = $state('');

    $effect(() => {
        // Track every input but bail before recomputing if typing.
        const stepNode = projectStepNode;
        const exceptionNode = projectExceptionNode;
        const animating = $animatingNodes;
        const sounding = $soundingNodes;
        const outputs = selectedOutputs;
        const inBlocks = $blocks;
        const _src = source;
        const _project = project;
        // Track the published conflicts so the underlines refresh when analysis
        // (re)publishes them — e.g. on load the project is analyzed slightly
        // after first render, and without this dependency the conflict
        // underlines computed from project.getConflictedNodes() would vanish
        // until some other tracked input (like a caret move) re-ran this effect.
        $nodeConflicts;
        if ($keyboardEditIdle === IdleKind.Typing) {
            projectHighlights = new Highlights();
            return;
        }
        projectHighlights = getProjectHighlights(
            _src,
            _project,
            stepNode,
            exceptionNode,
            animating,
            sounding,
            outputs,
            inBlocks,
        );
    });

    // Caret-derived slice (selected/hovered/delimiter/related entries).
    // During a held-key or typing flurry we return an empty Highlights so
    // the decorative outlines disappear rather than stick to the old
    // position the caret has visually moved away from. Together with the
    // merged-highlights diff below, this means the publish during the
    // flurry is a single emit-empty at the start; subsequent presses see
    // an unchanged merged result and don't fire the highlights store
    // (which would otherwise trigger updateOutlines and re-measure
    // caretParent's rows — the dominant per-press JS cost on vertical
    // movement, since each press lands in a different token whose parent
    // often contains many descendants). The outlines snap back to the
    // final position when $keyboardEditIdle flips to Idle and
    // displayedCaret catches up.
    let caretHighlights = $derived.by(() => {
        if (deferDisplayUpdate && $keyboardEditIdle !== IdleKind.Idle)
            return new Highlights();
        return getCaretHighlights(source, project, displayedCaret, $blocks);
    });

    // Drag-derived slice. Skip when there is no drag/hover-select to avoid the
    // O(n) drop-target walk in getDragHighlights. Drag-and-drop is disabled in a
    // read-only editor (e.g. viewing an older checkpoint), so ignore the dragged
    // node there — only shift-drag text selection still highlights.
    let dragHighlights = $derived.by(() => {
        const activeDragged = editable ? $dragged : undefined;
        if (activeDragged !== undefined || (selectingWithShift && !$blocks))
            return getDragHighlights(
                source,
                project,
                activeDragged,
                $hovered,
                $insertion,
                $blocks,
                selectingWithShift,
                currentTargetPermitted,
            );
        return new Highlights();
    });

    // Emphasis slice: when the Annotations sidebar emphasizes a conflict, wiggle
    // its underline here. Only react to sidebar-origin emphasis (editor-origin
    // emphasis is the editor telling the sidebar, so reacting to it would loop).
    let attentionHighlights = $derived.by(() => {
        const emphasis = $emphasizedConflict;
        const slice = new Highlights();
        if (
            emphasis !== undefined &&
            emphasis.origin === 'sidebar' &&
            source.has(emphasis.node)
        )
            slice.add(source, emphasis.node, 'attention');
        return slice;
    });

    // Scroll the emphasized conflict's node into view when the sidebar emphasizes
    // it. Keyed on nonce so re-emphasizing the same node still scrolls.
    let lastScrolledEmphasisNonce: number | undefined = undefined;
    $effect(() => {
        const emphasis = $emphasizedConflict;
        if (
            emphasis === undefined ||
            emphasis.origin !== 'sidebar' ||
            !source.has(emphasis.node) ||
            emphasis.nonce === lastScrolledEmphasisNonce
        )
            return;
        lastScrolledEmphasisNonce = emphasis.nonce;
        const node = emphasis.node;
        untrack(() => revealNode(node));
    });

    // Reference slice: the code the message being written is about (#820). One
    // node, only while somebody is writing about it — the sent references are
    // marked in the gutter instead, since an outline per message overlapped
    // itself and led nowhere back to the conversation.
    let referenceHighlights = $derived.by(() => {
        const slice = new Highlights();
        const node = linkedNode ? $linkedNode : undefined;
        if (node !== undefined) slice.add(source, node, 'referenced');
        return slice;
    });

    // Merge the slices and publish only when the result actually changed.
    // Skipping the store set on no-op caret moves prevents updateOutlines, the
    // scroll effect, and every NodeView's highlight derived from re-running.
    $effect(() => {
        const newHighlights = Highlights.merge(
            projectHighlights,
            caretHighlights,
            dragHighlights,
            attentionHighlights,
            referenceHighlights,
        );
        const current = untrack(() => get(highlights));
        if (!current.equals(newHighlights)) highlights.set(newHighlights);
    });

    // Cache of measured per-row Rects keyed by node-view. updateOutlines
    // populates and reads it so a highlight refresh that adds/removes one
    // entry doesn't re-measure every other entry's rows. Invalidated whenever
    // layout-affecting state changes (source/blocks/zoom) or the editor
    // resizes.
    let outlineRowsCache = new WeakMap<HTMLElement, Rect[]>();
    $effect(() => {
        // Tracking these intentionally so the cache is reset on layout changes.
        source;
        $blocks;
        zoom;
        editorWidth;
        editorHeight;
        outlineRowsCache = new WeakMap();
    });

    // Bumped by descendants whose visible content changed shape (e.g. a
    // sequence expanded/collapsed). Drives the outline effect to re-measure,
    // since neither editor size nor the highlight set will have changed.
    let outlineRevision = $state(0);
    function refreshHighlights() {
        outlineRowsCache = new WeakMap();
        // A shape change can (un)mount node views, so drop the node→element cache
        // too — otherwise a node cached as null stays unresolved after it renders.
        nodeViewCache = new Map();
        outlineRevision++;
    }

    // The inline values rendered next to expressions while stepping shift the
    // layout when they appear, and shift it back when they disappear on play.
    // Neither the source nor the highlight set changes, so the caret/delimiter
    // and conflict outlines would otherwise stick to the previous layout — most
    // visibly, the matching-delimiter highlight ends up out of place after
    // pausing/playing. Refresh (which drops the cached node rects and bumps the
    // outline revision so the outlines remeasure) on every broadcast that can
    // change them. We refresh on all of those, not just the play/pause transition or step
    // advances, because the values that reflow the editor can appear on a later
    // broadcast than the one that flips the state — so a single
    // transition-time remeasure can read the pre-reflow layout. It follows the
    // stepped evaluation those values render from, rather than the raw store,
    // which emits every frame while playing and made a long animating outline
    // re-measure every token of it per frame.
    // Untrack the call: refreshHighlights does `outlineRevision++`, whose
    // implicit read would otherwise register outlineRevision as a dep of this
    // effect and the subsequent write would re-trigger us — infinite loop.
    $effect(() => {
        if ($steppedEvaluation !== undefined) untrack(refreshHighlights);
    });

    // Folding/unfolding (including auto-expand/re-fold) collapses or expands code,
    // moving the highlighted tokens, so re-measure the outlines when the EFFECTIVE
    // folded set changes. Untracked for the same reason as the effect above.
    $effect(() => {
        $effectiveFolded;
        untrack(refreshHighlights);
    });

    // When the effective folds change, re-run the caret through the store's
    // fold normalization (normalizeFolded): folding a node the caret is inside
    // snaps an interior text position to the fold boundary, and a wholly-hidden
    // node selection to the fold node. This also fires post-render, so it
    // corrects any caret set in the same tick as a fold toggle (before the DOM
    // reflected it) and re-checks a restored caret once tokens render. Note: it
    // re-pushes the already-normalized baseCaret, so unfolding leaves the caret
    // at the boundary it snapped to rather than teleporting back into the
    // newly-revealed content.
    $effect(() => {
        $effectiveFolded;
        untrack(() => caret.set(get(baseCaret)));
    });

    // Persist folds (as node paths) whenever the set CHANGES. The re-resolve
    // effect rebuilds `folded` with fresh node refs on every edit, firing this
    // even when the folds are structurally unchanged; comparing the serialized
    // paths skips the (synchronous localStorage) write in that common case, so a
    // write only happens on an actual fold/unfold — never on the keystroke path.
    let lastPersistedFolds: string | undefined = undefined;
    $effect(() => {
        const set = $folded;
        untrack(() => {
            if (!remembersView()) return;
            const paths = [...set]
                .filter((n) => source.root.has(n))
                .map((n) => source.root.getPath(n));
            const key = JSON.stringify(paths);
            if (key === lastPersistedFolds) return;
            lastPersistedFolds = key;
            Settings.setProjectFolds(
                project.getID(),
                project.getIndexOfSource(source),
                paths,
            );
        });
    });

    // After an edit (new AST), re-resolve the persisted fold paths against the
    // new tree so the folded set tracks live nodes; paths that no longer resolve
    // are dropped. Skipped when there are no folds so plain editing pays nothing.
    $effect(() => {
        source;
        untrack(() => {
            if (!editable) return;
            const resolved = new Set(localFolded());
            // Anything long that just arrived — an imported song, a pasted
            // block — arrives folded, whatever was remembered before it.
            for (const node of newlyLong()) resolved.add(node);
            const current = get(folded);
            if (resolved.size === 0 && current.size === 0) return;
            folded.set(resolved);
        });
    });

    // Re-measure outlines when an ancestor of the editor finishes a CSS
    // animation. Matters for the editor inside ExampleUI: its container
    // paragraph in MarkupHTMLView animates from transform: scaleY(0) to
    // scaleY(1), and getBoundingClientRect on descendants reflects the
    // mid-animation transform. If $animatingNodes populates while the
    // ancestor is mid-pop, the cached rects stay collapsed and the
    // animating outline ends up rendering above the editor. ResizeObserver
    // does not fire on transform changes, so we listen for animationend
    // bubbling up and refresh once the ancestor is at its final transform.
    $effect(() => {
        if (editor === null) return;
        const editorEl = editor;
        const handler = (event: AnimationEvent) => {
            if (
                event.target instanceof Element &&
                event.target !== editorEl &&
                event.target.contains(editorEl)
            ) {
                outlineRowsCache = new WeakMap();
                if ($highlights)
                    tick().then(() => {
                        outlines = updateOutlines(
                            $highlights,
                            writingLayout,
                            $locales.getDirection() === 'rtl',
                            $blocks,
                            getNodeView,
                            outlineRowsCache,
                        );
                    });
            }
        };
        document.addEventListener('animationend', handler);
        return () => document.removeEventListener('animationend', handler);
    });

    // Update the outline positions any time the highlights change, but only after we're done rendering.
    let outlines = $state<HighlightSpec[]>([]);
    $effect(() => {
        /** Update outlines when blocks mode changes. */
        $blocks;
        /** Re-run on layout-affecting state too. The highlights store skips
         * publishing when the highlighted node set is unchanged (e.g. the
         * same nodes stay in $animatingNodes frame-to-frame), so without
         * this the outlines would keep their stale positions after the
         * editor reflows (a tile opens, zoom changes, etc.). */
        editorWidth;
        editorHeight;
        zoom;
        outlineRevision;
        // Re-measure when statement virtualization scrolls new statements in:
        // highlighted nodes that were off-window (no element, so no outline) get
        // their outlines once they render.
        $windowRevision;
        if ($highlights)
            tick().then(() => {
                outlines = updateOutlines(
                    $highlights,
                    writingLayout,
                    $locales.getDirection() === 'rtl',
                    $blocks,
                    getNodeView,
                    outlineRowsCache,
                );
            });
        /** Remove the caret selection if in blocks mode and its a range. */
        if ($blocks && $caret.isRange())
            caret.set($caret.withPosition($caret.position[1]));
    });

    // When the caret changes, and it's a range, compute a range highlight.
    let rangeHighlight: Outline | undefined = $derived(
        $caret.isRange()
            ? getRangeOutline(
                  $caret.source,
                  $caret.position[0],
                  $caret.position[1],
                  getNodeView,
                  writingLayout,
                  $locales.getDirection() === 'rtl',
                  $blocks,
              )
            : undefined,
    );

    // The current search match ranges (grapheme [start, end) in source text),
    // or empty when search is closed or the query is blank. A pure model
    // computation shared by the highlight outlines, match navigation, and the
    // replace UI.
    let searchMatches = $derived(
        searchActive && searchQuery.trim().length > 0
            ? getSearchMatches(source, searchQuery, $locales.getLanguages())
            : [],
    );

    // Auto-expand: compute the effective folded set as `folded` minus nodes that
    // should temporarily render expanded — because the debugger stepped into
    // them, or a search match is inside them. They re-fold once the trigger
    // moves away. Caret placement and highlights deliberately do NOT auto-expand
    // (folding is manual); only stepping and search reveal folded code.
    $effect(() => {
        const f = $folded;
        const step = projectStepNode;
        const matches = searchMatches;
        untrack(() => {
            const next = new Set<Node>();
            for (const node of f) {
                // Stepped into?
                if (step && (node === step || node.contains(step))) continue;
                // A search match inside the node's text range?
                if (matches.length > 0) {
                    const start = source.getNodeFirstPosition(node);
                    const end = source.getNodeLastPosition(node);
                    if (
                        start !== undefined &&
                        end !== undefined &&
                        matches.some((m) => m.start < end && m.end > start)
                    )
                        continue;
                }
                next.add(node);
            }
            const cur = get(effectiveFolded);
            if (next.size !== cur.size || [...next].some((n) => !cur.has(n)))
                effectiveFolded.set(next);
        });
    });

    // Outlines for the editor search: one clipped range outline per matched
    // substring, using the same getRangeOutline machinery as the range
    // selection above so it highlights just the matched text and works in
    // blocks mode. Recomputed after render (tick) and on the same
    // layout-affecting state as the node outlines, so matches track reflows
    // (zoom, resize, blocks toggle, sequence expand/collapse).
    let searchOutlines = $state<Outline[]>([]);
    $effect(() => {
        // Track the matches and layout-affecting state.
        const matches = searchMatches;
        $blocks;
        editorWidth;
        editorHeight;
        zoom;
        outlineRevision;
        // Re-measure on virtualization window changes so matches (re)highlight as
        // their statements scroll into view — off-window matches have no element.
        $windowRevision;
        const rtl = $locales.getDirection() === 'rtl';
        if (matches.length === 0) {
            searchOutlines = [];
            return;
        }
        tick().then(() => {
            searchOutlines = matches
                .map((match) =>
                    getRangeOutline(
                        source,
                        match.start,
                        match.end,
                        getNodeView,
                        writingLayout,
                        rtl,
                        $blocks,
                    ),
                )
                .filter((outline): outline is Outline => outline !== undefined);
        });
    });

    // When the query changes, move the caret to the first match so the user
    // lands on a result; the caret's own scroll-into-view (CaretView) brings it
    // on screen if it was scrolled off. Tracks only the query/active — not the
    // caret — so navigating with the next-match command doesn't re-trigger this
    // and snap back to the first.
    $effect(() => {
        const active = searchActive;
        const query = searchQuery.trim();
        if (!active || query.length === 0) return;
        untrack(() => {
            const first = searchMatches[0];
            if (first !== undefined) {
                pendingCaretCause = 'search';
                caret.set($caret.withPosition(first.start));
                announceSearchMatch(searchMatches, first);
            }
        });
    });

    // When search closes, return focus to the editor — closing always comes
    // from an explicit toggle (button, command, or Cmd/Ctrl+F in the field),
    // and the field or toggle button held focus, so without this it would fall
    // to the body. Track the previous value with a plain (non-reactive) flag so
    // this only fires on a true→false transition, not on mount.
    let searchWasActive = false;
    $effect(() => {
        const active = searchActive;
        if (searchWasActive && !active)
            // Wait for the field to unmount before refocusing.
            tick().then(() =>
                grabFocus('Returning focus to editor after closing search.'),
            );
        // Opening and closing alternate, so the two confirmations never repeat.
        if (searchWasActive !== active && $announce)
            $announce(
                'command',
                $locales.getLanguages()[0],
                $locales.getPrimaryPlainText((l) =>
                    active
                        ? l.ui.feedback.searchOpened
                        : l.ui.feedback.searchClosed,
                ),
            );
        searchWasActive = active;
    });

    /** Say which match the caret is on; a held key streams these, so only the
     *  latest matters, and the index is what keeps two different. */
    function announceSearchMatch(
        matches: { start: number }[],
        match: { start: number },
    ) {
        if (!$announce) return;
        $announce(
            'command-state',
            $locales.getLanguages()[0],
            $locales
                .concretize((l) => l.ui.feedback.searchMatch, {
                    index: matches.indexOf(match) + 1,
                    count: matches.length,
                })
                .toText(),
        );
    }

    // When the caret changes in block mode and the editor is focused, see if we need to focus a token widget.
    $effect(() => {
        if ($blocks && $caret && focused) {
            if ($caret.isNode() && $caret.position instanceof Token) {
                const token = $caret.position;
                const widget = editor?.querySelector(
                    `.token-editor[data-id="${token.id}"]`,
                );
                if (widget instanceof HTMLElement) {
                    setKeyboardFocus(
                        widget,
                        'Focusing token editor after caret or focus change',
                    );
                }
            }
        }
    });
</script>

<!-- Drop what's being dragged if the window loses focus. -->
<svelte:window onblur={handleRelease} />

<!--
    iOS Safari preserves document.activeElement across a backgrounded tab
    (switching apps, locking the device, etc.) even though the on-screen
    keyboard is gone. On return, the next tap calls grabFocus(), but
    setKeyboardFocus's "already focused" short-circuit then skips .focus()
    so the keyboard never reappears — until the user taps something else
    first to move activeElement off the textarea. Blurring on visibility
    change resets the state so the next tap re-focuses cleanly.
-->
<svelte:document
    onvisibilitychange={() => {
        if (document.hidden && input && document.activeElement === input)
            input.blur();
    }}
/>

<!--
    The editor is one large widget (role="application") so keyboard keys go
    through to the editing commands rather than the screen reader's virtual
    cursor. With no virtual cursor nothing can read a node's description, so
    NodeViews inside carry none (RootView's `describe={false}`); what the
    caret is on, and what each edit did, is announced via the centralized
    live region instead.
-->
<!-- The editor overrides --wordplay-writing-mode locally (`.editor`'s rule
     consumes it), so its layout comes from this source's own glyphs rather than
     from how the creator has chosen to read the interface. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
    data-testid="editor"
    class="editor {$evaluation !== undefined && $evaluation.playing
        ? 'playing'
        : 'stepping'}"
    class:evaluation-mode={$evaluation?.mode === 'play' ||
        $evaluation?.mode === 'debug'}
    class:readonly={!editable}
    style:--wordplay-writing-mode={writingLayout}
    class:focused
    class:dragging={dragCandidate !== undefined || $dragged !== undefined}
    class:invalid-drop={$dragged !== undefined &&
        (!editable || !validDropTarget)}
    class:density-compact={$blockDensity === 'compact'}
    class:density-spacious={$blockDensity === 'spacious'}
    class:wrap={$wrap && !$blocks}
    data-uiid="editor"
    role="application"
    style:--zoom={`${zoom}pt`}
    aria-label={`${$locales.getPrimaryPlainText((l) => l.glossary.editor.word)} ${$locales.getName(
        source.names,
    )}${viewingLabel}, ${$locales.getPrimaryPlainText((l) =>
        $blocks
            ? l.ui.dialog.settings.mode.blocks.labels[1]
            : l.ui.dialog.settings.mode.blocks.labels[0],
    )}${
        !editable
            ? ` ${$locales.getPrimaryPlainText((l) => l.ui.source.cursor.ignored.readOnly)}`
            : ''
    }`}
    aria-expanded={menu !== undefined}
    aria-controls={menu === undefined ? undefined : menu.getID()}
    dir={$locales.getDirection()}
    data-id={source.id}
    bind:this={editor}
    bind:clientWidth={editorWidth}
    bind:clientHeight={editorHeight}
    onpointerdown={handlePointerDown}
    onpointerup={handleRelease}
    onpointermove={handlePointerMove}
    onpointercancel={handlePointerCancel}
    onpointerleave={handlePointerLeave}
    onmousedown={(event) => {
        // iOS Safari fires synthetic mousedown after a touchend even though
        // we handled the gesture via pointer events, and the default action
        // of that synthetic mousedown blurs the (programmatically focused)
        // textarea — which is what dismisses the on-screen keyboard a
        // moment after a tap. Calling preventDefault here cancels that
        // focus side-effect. Real mouse/pen mousedown is already suppressed
        // by the preventDefault on pointerdown, so the only events that
        // reach this handler in practice are the touch-synthesized ones.
        event.preventDefault();
    }}
    onkeydown={handleKeyDown}
    onfocusin={() => {
        // If the active element is a widget for a token in this editor's source,
        // set the caret to that token.
        if (
            $blocks &&
            document.activeElement &&
            document.activeElement instanceof HTMLElement &&
            document.activeElement.classList.contains('token-editor')
        ) {
            const widget = document.activeElement;
            const id = widget.dataset.id;
            if (id !== undefined) {
                const node = source.getNodeByID(parseInt(id));
                if (node !== undefined) {
                    caret.set($caret.withPosition(node));
                }
            }
        }
    }}
>
    {#if rangeHighlight}
        <Highlight
            outline={rangeHighlight}
            underline={rangeHighlight}
            types={['selected']}
            above={false}
        />
    {/if}

    <!-- Render highlights below the code -->
    {#each outlines as outline}
        <Highlight
            {...outline}
            above={false}
            types={outline.types}
            ignored={shakeCaret}
        />
    {/each}
    <!--
        If the caret is a position, render the invisible text field that allows us to capture inputs
        We put it here, before rendering the code, so anything focusable in the code comes after this.
        That way, all controls are just a tab away.
    -->
    <textarea
        id={getInputID()}
        data-defaultfocus
        aria-autocomplete="none"
        aria-haspopup="menu"
        aria-activedescendant={menu !== undefined &&
        menu.isLive() &&
        menu.hasSelection()
            ? `menuitem-${menu.getSelectionID()}`
            : undefined}
        aria-label={$locales.getPrimaryPlainText((l) => l.ui.edit.area)}
        autocomplete="off"
        autocapitalize="none"
        spellcheck="false"
        class="keyboard-input"
        class:composing
        style:left={composing && caretLocation
            ? `${caretLocation.left}px`
            : null}
        style:top={composing && caretLocation ? `${caretLocation.top}px` : null}
        bind:this={input}
        oninput={handleTextInput}
        oncompositionstart={handleCompositionStart}
        oncompositionend={handleCompositionEnd}
        onpaste={handlePaste}
        onfocusin={() => (focused = true)}
        onfocusout={() => {
            focused = false;
            // If we're composing and lose focus, end the composition.
            if (composing) handleCompositionEnd();
        }}></textarea>
    <!-- Render the program, contained by a boundary so a render exception can't
         blank the editor (see renderFailures above). -->
    <svelte:boundary
        onerror={(error, reset) => {
            // Log since the automatic retry would otherwise hide the failure.
            // The prefix lets telemetry (and the editor-fuzz e2e test) tell a
            // contained render crash apart from unrelated console noise.
            console.error(
                '[editor-render-error]',
                error instanceof Error ? (error.stack ?? error) : error,
            );
            renderFailures++;
            // Transient mid-flush inconsistencies (see NodeView's renderNode)
            // are gone by the next tick, so retry immediately a few times;
            // after that, wait for the next edit to reset via the effect above.
            if (renderFailures <= 3) tick().then(reset);
            else pendingBoundaryReset = reset;
        }}
    >
        <RootView
            node={source}
            spaces={source.spaces}
            describe={false}
            {locale}
            {localeTexts}
            caret={$caret}
            {editable}
            {values}
            blocks={$blocks}
            lines={$showLines}
            inline={false}
            layout={writingLayout}
            wrap={$wrap && !$blocks}
            {diff}
        />
        {#snippet failed(error, reset)}
            <!-- Usually visible for a single tick before the automatic retry, but a
                 deterministic crash exhausts the retry budget, so offer the error and a
                 manual reset rather than leaving the view with no way out. -->
            <TileMessage error>
                <LocalizedText path={(l) => l.ui.project.error.tile} />
                <p
                    ><Button
                        tip={(l) => l.ui.project.error.reset}
                        action={reset}
                        background
                        ><LocalizedText
                            path={(l) => l.ui.project.error.reset}
                        /></Button
                    ></p
                >
                <Note>{'' + error}</Note>
            </TileMessage>
        {/snippet}
    </svelte:boundary>
    <!-- Render highlights above the code -->
    {#each outlines as outline}
        <Highlight
            {...outline}
            types={outline.types}
            above={true}
            ignored={shakeCaret}
        />
    {/each}
    <!-- If a range outline, rander it -->
    {#if rangeHighlight}
        <Highlight
            outline={rangeHighlight}
            underline={rangeHighlight}
            types={['selected']}
            above={true}
            ignored={shakeCaret}
        />
    {/if}
    <!-- Render search match outlines above the code so they stay visible
         over opaque token blocks in blocks mode. -->
    {#each searchOutlines as outline}
        <Highlight
            {outline}
            underline={outline}
            types={['search']}
            above={true}
        />
    {/each}

    <!-- Render the caret on top of the program -->
    <CaretView
        caret={$caret}
        blocks={$blocks}
        {editable}
        blink={$keyboardEditIdle === IdleKind.Idle &&
            focused &&
            editable &&
            restoredPosition === undefined &&
            !caretSetByPointer}
        ignored={shakeCaret}
        {getTokenViews}
        viewport={editor}
        {writingLayout}
        {zoom}
        placedByPointer={caretSetByPointer}
        bind:location={caretLocation}
    />
    {#if steppable !== undefined && stepperPosition !== undefined}
        <NumberStepper position={stepperPosition} step={stepNumber} />
    {/if}
    <!-- Floating per-peer caret overlays, anchored to token positions in
         this source. Always mounted because CRDT is always-on, but the
         component renders nothing when no remote peers are publishing
         presence here — so a solo user sees no overlay chrome. -->
    <RemoteCaretOverlay
        projectID={project.getID()}
        sourceIndex={project.getIndexOfSource(source)}
        {source}
        viewport={editor}
        blocks={$blocks}
        {getNodeView}
        {writingLayout}
        rtl={$locales.getDirection() === 'rtl'}
    />
    <!--
        This is a localized description of the current caret position, a live region for screen readers,
        and a visual label for sighted folks.
     -->
    {#key displayedCaret.position}
        {@const descriptionLeft =
            caretLocation === undefined
                ? undefined
                : Math.min(caretLocation.left)}
        {@const descriptionTop =
            caretLocation === undefined
                ? undefined
                : Math.min(caretLocation.bottom)}
        <!-- Display-only caret tooltip: pointerdown is stopped only so a
             click on the tooltip doesn't relocate the caret underneath it;
             there is no interaction to make keyboard-accessible. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
            class="caret-description highlight-surface"
            class:ignored={shakeCaret}
            class:visible={(($keyboardEditIdle === IdleKind.Idle ||
                !deferDisplayUpdate) &&
                displayedCaret.isNode()) ||
                keyIgnoredReason !== undefined}
            onpointerdown={(event) => event.stopPropagation()}
            bind:this={descriptionElement}
            style:left={descriptionPos
                ? `${descriptionPos.left}px`
                : descriptionLeft
                  ? `calc(${descriptionLeft}px - ${OutlinePadding}px)`
                  : undefined}
            style:top={descriptionPos
                ? `${descriptionPos.top}px`
                : descriptionTop
                  ? `${descriptionTop}px`
                  : undefined}
            data-left={descriptionPos ? descriptionPos.left : descriptionLeft}
            >{#if displayedCaret.position instanceof Node}
                {@const relevantConcept = concepts?.getRelevantConcept(
                    displayedCaret.position,
                )}
                <span class="node-label">
                    <!-- Make a link to the node's documentation -->
                    {#if relevantConcept}<ConceptLinkUI
                            link={relevantConcept}
                            label={DOCUMENTATION_SYMBOL}
                        />{/if}
                    <!-- Show the node's label and type -->
                    {displayedCaret.position.getLabel(
                        $locales,
                    )}{#if displayedCaretExpressionType}&nbsp;{TYPE_SYMBOL}&nbsp;{displayedCaretExpressionType.toWordplay()}{/if}
                    {#if editable}<MenuTrigger
                            anchor={displayedCaret.position}
                        />{/if}
                </span>{#if !(displayedCaret.position instanceof Token)}<em
                        class="node-description"
                        ><!-- The doc's first sentence, like the autocomplete
                             menu — the content description is redundant here,
                             since the label above already names the node.
                             Rendered as markup so concept links survive. --><MarkupHTMLView
                            markup={getMenuNoteMarkup(
                                displayedCaret.position,
                                context,
                                $locales,
                            )}
                            inline
                        /></em
                    >{/if}{/if}{#if keyIgnoredReason}<em>
                    &nbsp;<LocalizedText path={keyIgnoredReason} /></em
                >{/if}</div
        >
    {/key}
    <!-- Editor controls cluster: a single container pinned to the editor's
         top-right corner that stacks floating controls vertically (search on
         top, optional output preview below). A flex column means controls
         reflow rather than overlap, and new controls are just more children.
         The inner panel paints an always-visible bordered card that grows as
         controls appear or the search field expands. -->
    {#if searchable || (multipleSources && setOutputPreview)}
        <div class="editor-controls">
            <div class="editor-controls-panel">
                <!-- Floating search: a magnifying-glass toggle that reveals a
                     query field. Matched substrings are highlighted via
                     searchOutlines above the code. Only the ProjectView editor. -->
                {#if searchable}
                    <EditorSearch
                        bind:active={searchActive}
                        bind:query={searchQuery}
                        matchCount={searchMatches.length}
                        next={goToNextMatch}
                        {replace}
                    />
                {/if}
                {#if multipleSources && setOutputPreview}
                    <OutputPreview
                        {project}
                        {evaluator}
                        {source}
                        {selected}
                        select={setOutputPreview}
                    />
                {/if}
            </div>
        </div>
    {/if}
</div>

<style>
    .editor {
        /* How wide a comment gets in blocks before it wraps: what's in view, less
           room for what it's nested in, but never too narrow or wide to read. */
        --comment-measure: clamp(12em, 100cqi - 6em, 40em);
        /* Code is text, so it follows the creator's writing mode. Everything
           below is already written in flow-relative terms (flex column is the
           block axis; min-width/height are the box's own), so this is the only
           declaration the container needs. */
        writing-mode: var(--wordplay-writing-mode);
        white-space: nowrap;
        line-height: var(--wordplay-code-line-height);
        position: relative;
        /* Establish a stacking context so the below-layer highlight SVGs'
           negative z-index (see Highlight.svelte) stays INSIDE the editor:
           above its background, below its content — never beneath anything
           outside the editor. */
        isolation: isolate;
        /* Not redundant with the global `user-select: none`: the editor models
           selection with its own caret, so it keeps this if that ever goes. */
        user-select: none;
        -webkit-user-select: none;
        padding: var(--wordplay-spacing);
        flex: 1;
        cursor: text;
        margin-block-end: auto;
        min-inline-size: fit-content;
        min-block-size: fit-content;
        display: flex;
        flex-direction: column;
        gap: 0;
        font-size: calc(var(--wordplay-font-size) + var(--zoom));
    }

    /* Soft-wrap (text mode): break long lines at the token boundaries marked by
       <wbr> in Space.svelte, constraining the editor to the tile width instead of
       overflowing horizontally. pre-wrap preserves the explicit <br> newlines and
       leading-whitespace indentation. */
    .editor.wrap {
        white-space: pre-wrap;
        /* Release the fit-content floor on the axis the text runs along, which
           is what lets a line wrap at all. */
        min-inline-size: 0;
    }

    /* Read-only editor: a subtle 3px checkerboard texture signals the source can't be
       edited (e.g. viewing a past checkpoint). Off quadrants are transparent over the
       normal editor background; on quadrants are the alternating color. Both vars flow
       through light-dark(), so this adapts to dark mode. Tokens paint their own
       backgrounds on top, so the texture only shows in the gaps and never behind glyphs.
       Each quadrant is half the background-size, so a 6px tile yields 3px squares. */
    .editor.readonly {
        background-color: var(--wordplay-background);
        background-image: conic-gradient(
            var(--wordplay-alternating-color) 25%,
            transparent 0 50%,
            var(--wordplay-alternating-color) 0 75%,
            transparent 0
        );
        background-size: 6px 6px;
    }

    /* In play and debug modes the program's evaluation is on display — live,
       or held mid-step — and an evaluation-color border says so, which is
       otherwise invisible from the editor when the stage is in another tile.
       Inset so nothing shifts. Gated on the project mode (not `playing`) so
       doc examples' editors don't light up when their previews run. */
    .editor.evaluation-mode {
        box-shadow: inset 0 0 0 2px var(--wordplay-evaluation-color);
    }

    /* No `touch-action: none` here: this class turns on as soon as there's a drag
       *candidate*, i.e. at pointer-down, which would commit the browser to "this
       isn't a scroll" before we know the gesture's intent — the very thing the
       long-press gate exists to avoid. Suppression is set imperatively at real
       drag start instead (see handlePointerDown and handleEditHover). */
    .editor.dragging {
        cursor: grabbing;
    }

    /* During a drag, force one cursor across the whole editor subtree. Without this, per-node cursors
       (e.g. NodeView's `grab` on hover, which has high specificity) override the editor's drag cursor,
       so the affordance — especially no-drop over an invalid target — never appears. */
    .editor.dragging :global(*) {
        cursor: grabbing !important;
    }

    /* Over an invalid drop location — a blocked target, empty space, or a read-only editor — show that
       releasing here won't drop. */
    .editor.dragging.invalid-drop,
    .editor.dragging.invalid-drop :global(*) {
        cursor: no-drop !important;
    }

    /* The mirror holds a real, non-collapsed selection whenever a node or range
       is selected, so screen readers can derive selection bounds from it. iOS
       paints a focused field's selection as an overlay above the page, which
       `opacity: 0` doesn't suppress — and because the mirror lays the source out
       as plain wrapped text, that grey band lands near, but not on, the node the
       editor has drawn its own highlight around. Make its selection paint
       nothing; the range itself, and so the accessibility bounds, are untouched. */
    /* NodeView's debug bubbles render through ValueView, selectable elsewhere;
       here that would compete with the caret's own selection. */
    .editor :global(.value) {
        user-select: none;
        -webkit-user-select: none;
    }

    .keyboard-input::selection {
        background-color: transparent;
        color: transparent;
    }

    .keyboard-input {
        position: absolute;
        border: none;
        outline: none;
        caret-color: transparent;
        opacity: 0;
        /* Overlay the editor's content area with the editor's own text
           metrics, so the mirrored source lays out roughly where the rendered
           code is. Screen readers draw their selection/cursor rectangles from
           the bounds of the selected text range INSIDE the field — a 1px-wide
           field wrapped the source at one character per line, so selecting the
           whole program drew a rectangle hundreds of lines tall. */
        inset-inline-start: 0;
        top: 0;
        width: 100%;
        height: 100%;
        padding: var(--wordplay-spacing);
        font-family: var(--wordplay-code-font);
        /* The code size, not the old fixed 16px Safari-zoom guard: iOS zooms
           on focus below 16px, and the code size normally exceeds it. */
        font-size: calc(var(--wordplay-font-size) + var(--zoom));
        line-height: var(--wordplay-code-line-height);
        pointer-events: none;
        touch-action: none;
        resize: none;
        overflow: hidden;

        /* Helpful for debugging */
        /* outline: 1px solid red;
        opacity: 0.3; */
    }

    /* While an IME composition is in progress the textarea must be visible so the
       candidate window anchors to it. Style it to read as inline code at the caret
       (matching the editor's font, size, and color) instead of the browser's
       default white box painted over the program (#1054). Position comes from the
       inline caretLocation styles, applied only while composing; the base state
       overlays the whole editor instead. */
    .keyboard-input.composing {
        opacity: 1;
        width: auto;
        height: auto;
        padding: 0;
        background: var(--wordplay-background);
        color: var(--wordplay-foreground);
        caret-color: var(--wordplay-foreground);
        z-index: 1;
    }

    .caret-description {
        /* Background, text, and link colors come from .highlight-surface (app.html),
           the universal design for solid highlight-yellow surfaces. */
        position: absolute;
        padding-inline-start: var(--wordplay-spacing-half);
        padding-inline-end: var(--wordplay-spacing-half);
        border-radius: var(--wordplay-border-radius);
        opacity: 0;
        display: flex;
        flex-direction: column;
    }

    .caret-description.visible {
        opacity: 1;
    }

    /* The panel floats over the code it describes — when a node is selected it
       covers that node entirely — so it must not intercept presses, or the thing
       it describes can't be pressed to drag it. (It also stayed hit-testable
       while invisible, since opacity alone doesn't stop events.) Its own
       controls, the menu trigger and the concept links, opt back in. */
    .caret-description {
        pointer-events: none;
    }

    .caret-description :global(a),
    .caret-description :global(button),
    .caret-description :global([role='button']) {
        pointer-events: auto;
    }

    .caret-description.ignored {
        animation: shake calc(var(--animation-factor) * 250ms) linear;
    }

    .node-label {
        display: inline-flex;
        align-items: center;
        gap: var(--wordplay-spacing-half);
    }

    .node-description {
        display: block;
        font-size: var(--wordplay-small-font-size);
        opacity: 0.75;
    }

    /* Zero-height positioning shell pinned to the editor's top-right corner. It
       reserves no flex track (the code isn't pushed down) while its child panel
       overflows downward and paints above the code. */
    .editor-controls {
        /* Chrome inside a text surface, so it opts back out of the writing mode
           the editor sets. Without this its flow-relative pins (align-self,
           order) resolve against vertical text and the search field lands in the
           wrong corner — the same reason toolbars stay horizontal app-wide, one
           level further in. */
        writing-mode: horizontal-tb;
        position: sticky;
        top: 0;
        /* physical: this panel declares horizontal-tb above, so its pins must resolve against horizontal text. */
        right: 0;
        align-self: flex-end;
        height: 0;
        overflow: visible;
        z-index: 1;
        /* Visually first (top) while staying last in DOM/tab order. */
        order: -1;
        /* Pull the card up through the editor's top padding so its top edge meets
           the editor viewport's top border (the tile header's lower border) at
           scroll-top, instead of floating one spacing below it. The matching
           positive margin-bottom cancels this in flex layout (net height 0), so
           the code's own top padding is unchanged. */
        /* physical: pins to the editor viewport's top border, which is chrome
           and stays put whichever way the code reads. */
        margin-top: calc(-1 * var(--wordplay-spacing));
        margin-bottom: var(--wordplay-spacing);
    }

    /* The visible card: an always-on panel hanging from the top-right corner
       (top and right edges flush, a left/bottom border and rounded bottom-left
       inner corner). Controls stack top-to-bottom, right-aligned, with a gap, so
       they reflow as the search field expands rather than overlapping. */
    .editor-controls-panel {
        writing-mode: horizontal-tb;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: var(--wordplay-spacing);
        padding: var(--wordplay-spacing);
        background: var(--wordplay-background);
        border-inline-start: var(--wordplay-border-width) solid
            var(--wordplay-border-color);
        /* physical: the panel hangs from a screen corner, not a text edge. */
        border-bottom: var(--wordplay-border-width) solid
            var(--wordplay-border-color);
        border-end-start-radius: var(--wordplay-border-radius);
    }
</style>
