<script lang="ts">
    import { locales } from '#db/Database.ts';
    import type MicroBitLights from '#output/MicroBit/MicroBitLights.ts';

    interface Props {
        /** The display the program made; the stage shows the first. */
        lights: MicroBitLights;
    }

    let { lights }: Props = $props();
</script>

<!-- A panel in the stage's corner dock, shaped like the board's display, so a
     student without a board still sees the lights. Like the music panel it takes
     no place in the layout, so it never moves the creator's output. -->
<div
    class="microbit-lights"
    role="img"
    aria-label={lights.getDescription($locales)}
    data-uiid="microbit-lights"
>
    {#each lights.matrix as row, r (r)}
        {#each row as on, c (c)}
            <span class="light" class:on></span>
        {/each}
    {/each}
</div>

<style>
    .microbit-lights {
        margin: var(--wordplay-spacing);
        margin-block-end: 0;
        pointer-events: none;
        /* The board's display does not mirror in right-to-left text, and the
           spoken column numbers count from its left. */
        direction: ltr;
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        gap: var(--wordplay-spacing-half);
        padding: var(--wordplay-spacing-half);
        /* A share of the stage rather than of its type: the stage's em is in output
           units, which made the panel cover a small preview. */
        inline-size: 18%;
        min-inline-size: 3rem;
        aspect-ratio: 1;
        background: var(--wordplay-background);
        border: var(--wordplay-border-width) solid var(--wordplay-border-color);
        border-radius: var(--wordplay-border-radius);
    }

    /* Hollow is off and filled is on; the outline is the foreground so an unlit
       light still reaches 3:1 against the panel. */
    .light {
        border-radius: 50%;
        aspect-ratio: 1;
        border: var(--wordplay-border-width) solid var(--wordplay-foreground);
    }

    .light.on {
        background: var(--wordplay-foreground);
    }
</style>
