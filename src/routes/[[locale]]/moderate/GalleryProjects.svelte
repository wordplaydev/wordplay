<!-- The projects a gallery holds, which is what a listing decision is about (#938). -->
<script lang="ts">
    import ProjectCardSet from '#components/app/ProjectCardSet.svelte';
    import Spinning from '#components/app/Spinning.svelte';
    import { getUser } from '#components/project/Contexts.ts';
    import type Gallery from '#db/galleries/Gallery.ts';
    import type { ProjectCard } from '#db/projects/projectCard.ts';
    import { getProjectLink } from '../project/constants';
    import { localeGoto } from '#util/localeGoto.ts';

    interface Props {
        gallery: Gallery;
    }

    let { gallery }: Props = $props();

    const user = getUser();

    // By id, so a new copy of the same gallery doesn't read its cards again.
    let galleryID = $derived(gallery.getID());

    let cards = $state<ProjectCard[] | undefined>(undefined);
    $effect(() => {
        const showing = galleryID;
        const uid = $user?.uid ?? null;
        cards = undefined;
        // A moderator reads every card, as a curator does, so asks as one.
        import('#db/projects/ProjectCards.svelte.ts')
            .then(({ ProjectCards }) =>
                ProjectCards.forGallery(showing, 'curator', uid),
            )
            .then((loaded) => {
                // Another gallery may have come up while these were loading.
                if (galleryID === showing) cards = loaded;
            });
    });
</script>

{#if cards === undefined}
    <Spinning />
{:else}
    <ProjectCardSet
        set={cards}
        anonymize={false}
        edit={{
            description: (l) => l.ui.page.projects.button.viewproject,
            action: (card) => localeGoto(getProjectLink(card.id, false)),
            label: '👁️',
        }}
        remove={() => false}
        copy={false}
    />
{/if}
