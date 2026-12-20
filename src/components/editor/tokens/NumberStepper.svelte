<!-- ▲ and ▼ beside the selected number in blocks mode. Pressing steps it by
     one, and holding keeps stepping. It floats over the code rather than sitting
     in it, so selecting a number never moves what is around it. -->
<script lang="ts" module>
    /** How long a press is held before it repeats, then how often, in ms. */
    const HoldDelay = 400;
    const RepeatDelay = 130;
</script>

<script lang="ts">
    import {
        DecrementLiteral,
        IncrementLiteral,
        type Command,
    } from '#components/editor/commands/Commands.ts';
    import {
        toAriaKeyshortcuts,
        toShortcut,
    } from '#components/editor/commands/shortcuts.ts';
    import { locales } from '#db/Database.ts';
    import { onDestroy } from 'svelte';

    interface Props {
        /** Where the buttons go, in the editor's own coordinates. */
        position: { left: number; top: number };
        /** Step the selected number, and say whether focus goes to the code. */
        step: (direction: -1 | 1, focusAfter: boolean) => void;
    }

    let { position, step }: Props = $props();

    const steps: { command: Command; symbol: string; direction: -1 | 1 }[] = [
        { command: IncrementLiteral, symbol: '▲', direction: 1 },
        { command: DecrementLiteral, symbol: '▼', direction: -1 },
    ];

    let timer: ReturnType<typeof setTimeout> | undefined = undefined;

    function press(direction: -1 | 1, delay: number) {
        step(direction, true);
        timer = setTimeout(() => press(direction, RepeatDelay), delay);
    }

    function release() {
        clearTimeout(timer);
        timer = undefined;
    }

    onDestroy(release);
</script>

<svelte:window onblur={release} />

<div
    class="stepper"
    style:left="{position.left}px"
    style:top="{position.top}px"
>
    {#each steps as { command, symbol, direction }}
        {@const label = $locales.getPrimaryPlainText(command.description)}
        <button
            type="button"
            data-uiid={direction === 1 ? 'stepUp' : 'stepDown'}
            aria-label={label}
            aria-keyshortcuts={toAriaKeyshortcuts(command)}
            title="{label} ({toShortcut(command)})"
            onpointerdown={(event) => {
                if (event.button !== 0) return;
                // The caret and the focus stay on the number.
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                release();
                press(direction, HoldDelay);
            }}
            onpointerup={release}
            onpointercancel={release}
            onlostpointercapture={release}
            onkeydown={(event) => {
                // The editor mustn't take these as typing. The step itself is
                // the click the browser makes of them, once, in every browser.
                if (event.key === 'Enter' || event.key === ' ')
                    event.stopPropagation();
            }}
            onclick={(event) => {
                event.stopPropagation();
                // A press already stepped; a click with no press behind it is
                // the keyboard or assistive technology activating the button,
                // and focus stays here so it can be pressed again.
                if (event.detail === 0) step(direction, false);
            }}>{symbol}</button
        >
    {/each}
</div>

<style>
    .stepper {
        position: absolute;
        transform: translateX(-50%);
        writing-mode: horizontal-tb;
        display: flex;
        border-radius: var(--wordplay-border-radius);
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        background: var(--wordplay-background);
        overflow: hidden;
        z-index: 1;
    }

    button {
        min-inline-size: calc(1.25 * var(--wordplay-target-size));
        min-block-size: var(--wordplay-target-size);
        padding: 0;
        border: none;
        background: none;
        color: var(--wordplay-foreground);
        font-family: var(--wordplay-app-font);
        font-size: var(--wordplay-small-font-size);
        cursor: pointer;
        /* Holding repeats, so a long press must not select or pan. */
        touch-action: none;
        user-select: none;
    }

    button:hover {
        background: var(--wordplay-hover);
        color: var(--wordplay-hover-text);
    }

    button:focus-visible {
        outline: var(--wordplay-focus-width) solid var(--wordplay-focus-color);
        outline-offset: calc(-1 * var(--wordplay-focus-width));
    }
</style>
