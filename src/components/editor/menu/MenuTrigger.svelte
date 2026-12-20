<script lang="ts">
    import { locales } from '#db/Database.ts';
    import type { CaretPosition } from '#edit/caret/Caret.ts';
    import { isFieldPosition, type FieldPosition } from '#nodes/Node.ts';
    import {
        DOCS_SYMBOL,
        DROP_DOWN_SYMBOL,
        LOCALE_SYMBOL,
    } from '#parser/Symbols.ts';
    import {
        getProject,
        getRoot,
        getSetMenuAnchor,
    } from '#components/project/Contexts.ts';
    import { getTriggerLabel } from '#components/editor/menu/triggerLabel.ts';
    import {
        HoldToDrag,
        isTap,
        markHeld,
        type PressPoint,
    } from '#components/editor/menu/menuPointer.ts';
    import { onDestroy } from 'svelte';

    interface Props {
        anchor: CaretPosition | FieldPosition;
        insert?: boolean;
        /** Done instead of opening the menu, for a trigger that acts directly
         *  (a list's "+" that appends an empty slot). */
        activate?: (() => void) | undefined;
        /** More fields whose additions this opens too, so neighboring "+" are one. */
        also?: FieldPosition[];
    }

    let { anchor, insert = false, activate, also = [] }: Props = $props();

    const menuNode = getSetMenuAnchor();
    const field = $derived(isFieldPosition(anchor) ? anchor.field : undefined);

    const project = getProject();
    const root = getRoot();

    /** What this adds or chooses, by the name of its field, so that a row of
     *  "+" and "▾" can be told apart before pressing one. */
    function named(primary: boolean) {
        // One "+" for several fields is named for the first of them.
        return isFieldPosition(anchor)
            ? getTriggerLabel(
                  $locales,
                  $project,
                  root?.root,
                  anchor,
                  insert,
                  primary,
              )
            : undefined;
    }
    // Named once per change, not once per attribute: there is one of these
    // beside nearly every block.
    let label = $derived(named(true));
    let tip = $derived($locales.getLocales().length > 1 ? named(false) : label);
    let general = $derived((primary: boolean) =>
        primary
            ? $locales.getPrimaryPlainText((l) =>
                  activate ? l.ui.source.menu.append : l.ui.source.menu.show,
              )
            : $locales.getPlainText((l) =>
                  activate ? l.ui.source.menu.append : l.ui.source.menu.show,
              ),
    );

    function show(event: PointerEvent | KeyboardEvent) {
        if (event instanceof PointerEvent && event.button !== 0) return;
        if (activate) {
            event.stopPropagation();
            event.preventDefault();
            activate();
            return;
        }
        if (menuNode === undefined) return;

        if ($menuNode) {
            event.stopPropagation();
            event.preventDefault();
            $menuNode(anchor, also);
        }
    }

    /** Where the pointer went down. The menu opens on release, not press, so a
     *  scroll that happens to start on this 24×24 target scrolls instead of
     *  opening a menu the creator then has to dismiss. */
    let pressPoint: PressPoint | undefined = undefined;

    /** A finger's hold, which becomes a drag when it has been still long enough. */
    let holdTimer: ReturnType<typeof setTimeout> | undefined = undefined;

    function forget() {
        pressPoint = undefined;
        clearTimeout(holdTimer);
        holdTimer = undefined;
    }

    /** Give a press that became a drag back to the editor, from where it began. */
    function handOff(
        element: HTMLElement,
        pointer: { pointerId: number; pointerType: string },
        waited = false,
    ) {
        const press = pressPoint;
        forget();
        if (press === undefined) return;
        // A finger's moves are sent to what it touched first; let the editor
        // have them, as it does for its own blocks.
        if (element.hasPointerCapture(pointer.pointerId))
            element.releasePointerCapture(pointer.pointerId);
        const down = new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 1,
            clientX: press.x,
            clientY: press.y,
            pointerId: pointer.pointerId,
            pointerType: pointer.pointerType,
        });
        if (waited) markHeld(down);
        element.parentElement?.dispatchEvent(down);
    }

    onDestroy(forget);
</script>

<span
    class="trigger"
    data-field={field}
    data-parent={isFieldPosition(anchor) ? anchor.parent.id : undefined}
    role="button"
    tabindex="0"
    aria-haspopup={activate ? undefined : 'menu'}
    aria-label={label ?? general(true)}
    title={tip ?? general(false)}
    onpointerdown={(event) => {
        if (event.button !== 0) return;
        // Claim the gesture so the editor beneath doesn't move the caret, which
        // would hide the menu we're about to open.
        event.stopPropagation();
        forget();
        pressPoint = { x: event.clientX, y: event.clientY };
        // A finger that rests here is dragging the block, as it would be
        // anywhere else on it: on a small block this is most of what there is
        // to touch. One that lifts first is a tap, and one that moves, a scroll.
        if (event.pointerType === 'touch') {
            const element = event.currentTarget;
            const pointer = {
                pointerId: event.pointerId,
                pointerType: event.pointerType,
            };
            holdTimer = setTimeout(
                () => handOff(element, pointer, true),
                HoldToDrag,
            );
        }
    }}
    onpointermove={(event) => {
        // A press that travels is a drag of the block this sits in, not a choice:
        // hand the press back to the editor, from where it began. Otherwise most of
        // a small block (a note is 12px of numeral and 24px of this) can't be dragged.
        if (pressPoint === undefined) return;
        if (isTap(pressPoint, event)) return;
        // A finger that moved before its hold was up is scrolling.
        if (event.pointerType === 'touch' || event.buttons !== 1) forget();
        else handOff(event.currentTarget, event);
    }}
    onpointerleave={(event) => {
        // A press that left in one jump is still a drag while the button is
        // down; with it up, the press is over and must not be remembered for
        // a later drag that happens to cross this.
        if (event.buttons === 1 && event.pointerType !== 'touch')
            handOff(event.currentTarget, event);
        else forget();
    }}
    onpointerup={(event) => {
        if (pressPoint === undefined) return;
        const tap = isTap(pressPoint, event);
        forget();
        if (tap) show(event);
    }}
    onpointercancel={forget}
    onkeydown={(event) =>
        event.key === 'Enter' || event.key === ' ' ? show(event) : undefined}
    >{insert
        ? '+'
        : field === 'docs'
          ? DOCS_SYMBOL
          : field === 'language'
            ? LOCALE_SYMBOL
            : DROP_DOWN_SYMBOL}</span
>

<style>
    .trigger {
        color: var(--wordplay-chrome);
        font-size: var(--wordplay-font-size);
        font-style: normal;
        transition: transform calc(var(--animation-factor) * 0.1s);
        /* WCAG 2.5.8 requires pointer targets of at least 24×24px; the bare
           glyph is only ~7px wide. Centering it in a minimum box keeps the
           glyph size unchanged. */
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-inline-size: var(--wordplay-target-size);
        min-block-size: var(--wordplay-target-size);
        /* Drop the double-tap-zoom delay on this target without disabling panning. */
        touch-action: manipulation;
    }

    .trigger {
        margin-inline-end: var(--wordplay-spacing-half);
    }

    .trigger:hover,
    .trigger:focus {
        color: var(--wordplay-foreground);
        cursor: pointer;
    }

    .trigger:focus {
        outline: none;
        color: var(--wordplay-focus-color);
        transform: scale(2);
    }
</style>
