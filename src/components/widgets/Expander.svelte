<script lang="ts">
    import { getLocalizing, getTip } from '#components/project/Contexts.ts';
    import {
        canFocusTips,
        canHoverTips,
    } from '#components/widgets/tipTriggers.ts';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import { locales } from '#db/Database.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';

    interface Props {
        expanded: boolean;
        toggle: () => void;
        vertical?: boolean;
        label: LocaleTextAccessor;
        icons?: [string, string];
    }

    let { expanded, toggle, vertical = true, label, icons }: Props = $props();

    let view = $state<HTMLDivElement | undefined>(undefined);

    let hint = getTip();
    let localizing = getLocalizing();
    function showTip() {
        if (view) hint.showMarkup($locales.getMultilingualMarkup(label), view);
    }
    function hideTip() {
        hint.hide();
    }
</script>

<span class="expander-group"
    ><div
        role="button"
        class="expander {vertical ? 'vertical' : 'horizontal'}"
        class:expanded
        tabindex="0"
        aria-label={$locales.getPrimaryPlainText(label)}
        aria-expanded={expanded}
        onpointerdown={(event) => event.stopPropagation()}
        onclick={(event) => {
            // A click, not a pointerdown: screen readers activate a button by
            // dispatching a click alone, and a touch that starts a scroll shouldn't toggle.
            event.stopPropagation();
            toggle();
        }}
        onkeydown={(event) => {
            if (event.key !== ' ' && event.key !== 'Enter') return;
            // Space would also scroll the page, as it does on any element
            // that isn't a native button.
            event.preventDefault();
            toggle();
        }}
        onpointerenter={() => (canHoverTips() ? showTip() : undefined)}
        onpointerleave={hideTip}
        onfocus={(event) =>
            canFocusTips(event.currentTarget) ? showTip() : undefined}
        onblur={hideTip}
        bind:this={view}
        >{#if expanded}{icons ? icons[0] : '▲'}{:else}{icons
                ? icons[1]
                : '▼'}{/if}</div
    >{#if localizing?.on}<LocalizedText path={label} tipIcon />{/if}</span
>

<style>
    /* Anchors the localization tip badge to the expander's corner. */
    .expander-group {
        display: inline-flex;
        align-items: center;
        width: fit-content;
        position: relative;
    }

    .expander {
        display: inline-block;
        cursor: pointer;
        color: var(--wordplay-inactive-color);
        transition: transform ease-out;
        transition-duration: calc(var(--animation-factor) * 200ms);
    }

    .expander.vertical {
        text-align: center;
    }

    .expander.horizontal {
        text-align: start;
        transform-origin: center;
        transform: rotate(90deg);
    }

    .expander:focus {
        color: var(--wordplay-focus-color);
        outline: none;
    }

    .expander:hover {
        color: var(--wordplay-link-color);
    }
</style>
