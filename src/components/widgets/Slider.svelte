<script lang="ts">
    import { getLocalizing, getTip } from '#components/project/Contexts.ts';
    import {
        canFocusTips,
        canHoverTips,
    } from '#components/widgets/tipTriggers.ts';
    import setKeyboardFocus from '#components/util/setKeyboardFocus.ts';
    import { locales } from '#db/Database.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';
    import Decimal from 'decimal.js';
    import { tick } from 'svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';

    interface Props {
        value: number | undefined;
        min: number;
        max: number;
        unit: string;
        increment: number;
        label?: LocaleTextAccessor | undefined;
        tip: LocaleTextAccessor;
        start?: () => void;
        change?: (value: Decimal) => void;
        release?: (value: number | undefined) => void;
        precision?: number;
        editable?: boolean;
        id?: string | undefined;
    }

    let {
        value = $bindable(),
        min,
        max,
        unit,
        increment,
        label = undefined,
        tip,
        start = undefined,
        change = undefined,
        release = undefined,
        precision = 0,
        editable = true,
        id = undefined,
    }: Props = $props();

    let view: HTMLInputElement | undefined = $state(undefined);
    /** The visible title tooltip keeps the multilingual echo; the aria-label
     *  is primary-only since screen readers speak it in one voice. */
    let tooltip = $derived($locales.getPlainText(tip));
    let ariaLabel = $derived($locales.getPrimaryPlainText(tip));

    async function handleChange() {
        if (value !== undefined && change !== undefined)
            change(
                new Decimal(value)
                    // Add two digits of precision to percent units
                    .toDecimalPlaces(precision + (unit === '%' ? 2 : 0)),
            );
        await tick();
        if (view) setKeyboardFocus(view, 'Restoring focus after slider edit.');
    }

    let hint = getTip();
    let localizing = getLocalizing();
    function showTip() {
        if (view) hint.showMarkup($locales.getMultilingualMarkup(tip), view);
    }
    function hideTip() {
        hint.hide();
    }
</script>

<div class="component">
    <!-- 
        Add a zero width space to ensure that when sliders are in a 
        flex that is aligned by baseline, it properly aligns.
        Without this, it takes the bottom of the slider, which
        makes it vertically off center.
    -->
    &#8203;
    {#if label}
        <label for={id ?? 'label'}><LocalizedText path={label} /></label>
    {/if}
    <input
        class="slider"
        type="range"
        aria-label={ariaLabel}
        title={tooltip}
        id={id ?? 'label'}
        {min}
        {max}
        step={increment}
        bind:value
        bind:this={view}
        onpointerdown={() => start?.()}
        oninput={handleChange}
        onpointerup={() => release?.(value)}
        disabled={!editable}
        onpointerenter={() => (canHoverTips() ? showTip() : undefined)}
        onpointerleave={hideTip}
        onfocus={(event) =>
            canFocusTips(event.currentTarget) ? showTip() : undefined}
        onblur={hideTip}
    />
    <div class="text">
        {#if value === undefined}
            ø
        {:else}
            {(value * (unit === '%' ? 100 : 1)).toFixed(
                Math.max(0, precision),
            ) + unit}
        {/if}
    </div>
    {#if localizing?.on}<LocalizedText path={tip} tipIcon />{/if}
</div>

<style>
    .component {
        white-space: nowrap;
        /* Anchors the localization tip badge to the slider's corner. */
        position: relative;
        display: flex;
        flex-direction: row;
        gap: var(--wordplay-spacing);
        align-items: center;
        height: 1em;
        flex: 1;
    }

    .slider {
        flex: 1;
    }

    label {
        font-style: italic;
        font-size: var(--wordplay-small-font-size);
    }

    .text {
        text-overflow: ellipsis;
        overflow: hidden;
        white-space: nowrap;
        font-size: small;
        min-width: 3em;
    }

    input[type='range'] {
        height: 1em;
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        border-radius: var(--wordplay-border-radius);
        margin: 0 0;
        background: none;
        appearance: none;
        -webkit-appearance: none;
        /* Allow for it to be tiny */
        width: auto;
        min-width: 2em;
        box-shadow: var(--wordplay-border-width) var(--wordplay-border-width) 0
            var(--wordplay-border-color);
        transition:
            transform calc(var(--animation-factor) * 100ms),
            box-shadow calc(var(--animation-factor) * 100ms);
    }

    input[type='range']:hover {
        transform: translate(-1px, -1px);
    }

    input[type='range']:focus {
        outline: none;
    }

    input[type='range']::-webkit-slider-runnable-track {
        background: none;
        height: var(--wordplay-border-width);
    }

    input[type='range']::-moz-range-track {
        background: none;
        height: var(--wordplay-border-width);
    }

    input[type='range']::-webkit-slider-thumb {
        -webkit-appearance: none;
        height: 1em;
        width: 1em;
        margin-top: -0.45em;
        background: var(--wordplay-foreground);
        border-radius: 50%;
    }

    input[type='range']:focus-visible::-webkit-slider-thumb {
        background: var(--wordplay-focus-color);
    }

    input[type='range']::-moz-range-thumb {
        height: 1em;
        width: 1em;
        border: none;
        background: var(--wordplay-foreground);
        border-radius: 50%;
    }

    /* Firefox styles the thumb through its own pseudo-element, so it needs its
       own focus rule. Keep it separate from the WebKit one: a browser drops a
       whole rule when it doesn't know one of its selectors. */
    input[type='range']:focus-visible::-moz-range-thumb {
        background: var(--wordplay-focus-color);
    }
</style>
