<!-- A list of other people's projects, from their cards. A gallery's members
     used to hold every project in it whole to draw this; a card is all a tile
     shows, and a project is read when someone opens or acts on one. -->
<script lang="ts">
    import { disconnected, locales } from '#db/Database.ts';
    import type { ProjectCard } from '#db/projects/projectCard.ts';
    import type { LocaleTextAccessor } from '#locale/Locales.ts';
    import Button from '#components/widgets/Button.svelte';
    import ConfirmButton from '#components/widgets/ConfirmButton.svelte';
    import ProjectPreview from '#components/app/ProjectPreview.svelte';

    /** A control on a tile. `false` means this list doesn't offer it. */
    type CardAction =
        | {
              description: LocaleTextAccessor;
              label: string;
              action: (card: ProjectCard) => void;
          }
        | false;

    interface Props {
        set: ProjectCard[];
        edit: CardAction;
        copy: CardAction;
        /** A control that asks first. Per card, since it may depend on it. */
        remove: (card: ProjectCard) =>
            | {
                  description: LocaleTextAccessor;
                  prompt: LocaleTextAccessor;
                  label: string;
                  action: () => void;
              }
            | false;
        anonymize?: boolean;
        showCollaborators?: boolean;
    }

    let {
        set,
        edit,
        copy,
        remove,
        anonymize = true,
        showCollaborators = false,
    }: Props = $props();

    // By name, as every list of projects but one's own is.
    let listed = $derived(
        set
            .filter((card) => card.listed)
            .toSorted((a, b) =>
                a.name.localeCompare(b.name, $locales.getLanguages()),
            ),
    );
</script>

<div class="projects">
    {#each listed as card (card.id)}
        {@const removeMeta = remove(card)}
        <ProjectPreview {card} {anonymize} {showCollaborators}
            ><div class="controls">
                {#if edit}<Button
                        tip={edit.description}
                        action={() => edit.action(card)}
                        icon={edit.label}
                        background
                    ></Button>{/if}{#if copy}<Button
                        tip={copy.description}
                        action={() => copy.action(card)}
                        icon={copy.label}
                        background
                    ></Button>{/if}{#if removeMeta}<ConfirmButton
                        prompt={removeMeta.prompt}
                        tip={removeMeta.description}
                        action={() => removeMeta.action()}
                        icon={removeMeta.label}
                        enabled={!$disconnected}
                        background
                    ></ConfirmButton>{/if}</div
            ></ProjectPreview
        >
    {/each}
</div>

<style>
    /* The same grid ProjectPreviewSet lays its tiles out in. */
    .projects {
        width: 100%;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, 28em), 1fr));
        column-gap: var(--wordplay-spacing);
        row-gap: var(--wordplay-spacing);
        align-items: start;
        justify-items: start;
    }

    .controls {
        display: flex;
        flex-direction: row;
        gap: var(--wordplay-spacing);
    }
</style>
