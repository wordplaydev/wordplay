<script lang="ts">
    import { getLocalizing } from '#components/project/Contexts.ts';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import { locales } from '#db/Database.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';

    interface Props {
        on: boolean | undefined;
        label: LocaleTextAccessor;
        changed?: undefined | ((value: boolean | undefined) => void);
        editable?: boolean;
        /** Mandatory id for label */
        id: string | undefined;
    }

    let {
        on = $bindable(),
        label,
        changed = undefined,
        editable = true,
        id,
    }: Props = $props();

    /** The visible title tooltip keeps the multilingual echo (this widget has
     *  no Hint); the aria-label is primary-only since screen readers speak it
     *  in one voice. */
    let labelText = $derived($locales.getPlainText(label));
    let ariaLabel = $derived($locales.getPrimaryPlainText(label));
    let localizing = getLocalizing();

    function handleInput() {
        if (changed) changed(on);
    }
</script>

<!-- The zero-width space gives the group a line of text in the surrounding font, so its
     baseline is that line's and the box is centered on it, not on its own bottom edge. -->
<span class="checkbox-group"
    >&#8203;<input
        type="checkbox"
        aria-label={ariaLabel}
        title={labelText}
        {id}
        disabled={!editable}
        bind:checked={on}
        indeterminate={on === undefined}
        onchange={handleInput}
    />{#if localizing?.on}<LocalizedText path={label} tipIcon />{/if}</span
>

<style>
    /* Anchors the localization tip badge to the checkbox's corner. The group's baseline is
       its zero-width space's, and the box is centered on that line, so a row aligned by
       `baseline` (or by `first baseline`, for a label that wraps) centers the box on the
       label's first line, whatever the box's size or the label's line height. */
    .checkbox-group {
        display: inline-flex;
        align-items: center;
        width: fit-content;
        position: relative;
    }

    [type='checkbox'] {
        appearance: none;
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        /* The box is the whole target, so it is the target size, not 1rem. */
        width: var(--wordplay-target-size);
        height: var(--wordplay-target-size);
        min-width: var(--wordplay-target-size);
        min-height: var(--wordplay-target-size);
        cursor: pointer;
        box-shadow: var(--wordplay-border-width) var(--wordplay-border-width) 0
            var(--wordplay-border-color);
        transition:
            transform calc(var(--animation-factor) * 100ms),
            box-shadow calc(var(--animation-factor) * 100ms);
    }

    [type='checkbox']:hover {
        transform: translate(-1px, -1px);
    }

    [type='checkbox']:focus {
        outline: none;
        box-shadow: var(--wordplay-border-width) var(--wordplay-border-width) 0
            var(--wordplay-focus-color);
    }

    [type='checkbox']:checked {
        background: var(--wordplay-foreground);
        box-shadow: 0 0 0 var(--wordplay-border-color);
        transform: translate(
            var(--wordplay-border-width),
            var(--wordplay-border-width)
        );
    }

    /* :checked comes after :focus and replaces its focus shadow, so a checked
       box needs its own focus state. The fill turns from the foreground color
       to the focus color, as a focused Toggle does, and stays a filled box. */
    [type='checkbox']:checked:focus {
        background: var(--wordplay-focus-color);
    }

    input:indeterminate {
        transform: rotate(45deg);
    }
</style>
