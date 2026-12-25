<script lang="ts">
    import { browser } from '$app/env';
    import { goto } from '$app/navigation';
    import { DB, Galleries, locales } from '#db/Database.ts';
    import { getUser } from '#components/project/Contexts.ts';
    import { accessTo, type ProjectCard } from '#db/projects/projectCard.ts';
    import { onMount } from 'svelte';
    import type Gallery from '#db/galleries/Gallery.ts';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import Link from '#components/app/Link.svelte';
    import PreviewPlaceholder from '#components/app/PreviewPlaceholder.svelte';
    import ProjectPreview from '#components/app/ProjectPreview.svelte';
    import Subheader from '#components/app/Subheader.svelte';

    interface Props {
        gallery: Gallery;
    }

    let { gallery }: Props = $props();

    /** The card of the project currently shown in the tile. `null` while
     *  we're awaiting the first read; `undefined` after one that found
     *  nothing to show. */
    let card: ProjectCard | null | undefined = $state(null);

    const user = getUser();

    let description = $derived(
        gallery.getDescription($locales).split('\n').join('\n\n'),
    );

    // The template chooses its own plural form from this count; see plurals.ts.
    let countInputs = $derived({ count: gallery.getProjects().length });
    // Characters are counted separately and shown only when there are any, so
    // an ordinary project gallery's card reads exactly as it did (#822).
    let characterCount = $derived(gallery.getCharacters().length);
    let characterCountInputs = $derived({ count: characterCount });

    // Rotate through the gallery's projects every 4 seconds. The rotation
    // is a feature, not a workaround — it gives the card visual rhythm and
    // showcases multiple projects from the gallery without taking extra
    // space. The first project is shown immediately on mount so the tile
    // renders its (glyph-ready) preview right away instead of sitting on a
    // spinner; only the *rotation* start is offset by a random amount up to
    // the interval, so that when several GalleryPreview tiles render together
    // (e.g. on /galleries) they don't all flip at once. The unmount guard is
    // needed because `Projects.get(...)` is async (potentially hitting
    // Firestore), so a fetch that resolves after unmount mustn't write to
    // `project` ($state belongs to a now-destroyed effect).
    const ROTATION_MS = 4000;

    /** The size, in rem, of the preview tile (and of its empty-state placeholder). */
    const PREVIEW_SIZE = 6;

    onMount(() => {
        let unmounted = false;
        let timeoutID: NodeJS.Timeout | undefined;
        let index = 0;

        // A built-in gallery's projects are files, read as projects; anyone
        // else's are read once as cards, which is all a tile shows.
        const example = Galleries.getExampleGalleries().some(
            (known) => known.getID() === gallery.getID(),
        );
        // Asked again once sign-in settles: asked while signed out, the
        // answer was the public projects only, kept for the tile's lifetime.
        let cards: Promise<ProjectCard[]> | undefined = undefined;
        let askedAs: string | null | undefined = undefined;
        function galleryCards(): Promise<ProjectCard[]> {
            const uid = $user?.uid ?? null;
            if (cards !== undefined && askedAs === uid) return cards;
            askedAs = uid;
            cards = import('#db/projects/ProjectCards.svelte.ts').then(
                ({ ProjectCards }) => {
                    return ProjectCards.forGallery(
                        gallery.getID(),
                        accessTo(gallery.getCurators(), uid),
                        uid,
                    );
                },
            );
            return cards;
        }

        async function show(i: number) {
            // Swallow a failed runtime load or read: rotate() awaits this, so
            // an escaping rejection would stop this tile rotating for good.
            // Keep showing the last project and try again next tick.
            let next: ProjectCard | undefined;
            try {
                if (example) {
                    const id = gallery.getProjects()[i];
                    if (id === undefined) return;
                    next = (await (await DB.loadProjects()).get(id))?.getCard();
                } else {
                    const all = await galleryCards();
                    next = all.length === 0 ? undefined : all[i % all.length];
                }
            } catch (error) {
                console.error(error);
                return;
            }
            if (unmounted) return;
            card = next;
        }

        async function rotate() {
            if (unmounted) return;
            const projects = gallery.getProjects();
            if (projects.length > 0) {
                index = (index + 1) % projects.length;
                await show(index);
            }
            timeoutID = setTimeout(rotate, ROTATION_MS);
        }

        // Render the first project immediately, then stagger the start of
        // rotation so tiles don't all advance in unison.
        show(0);
        timeoutID = setTimeout(rotate, Math.random() * ROTATION_MS);
        return () => {
            unmounted = true;
            if (timeoutID !== undefined) clearTimeout(timeoutID);
        };
    });
</script>

<div class="gallery">
    <div class="previews">
        {#if gallery.getProjects().length === 0 || card === undefined}
            <!-- No project to show: hold the tile's space with a dashed
                 outline, so cards with and without projects line up. -->
            <PreviewPlaceholder size={PREVIEW_SIZE} loading={false} />
            <!-- The `!browser` guard keeps ProjectPreview off the server, since we
                 haven't structured the project database to run server side fetches
                 and SvelteKit builds fail. The placeholder holds the tile's space
                 there instead, so the card doesn't shift when the tile mounts. -->
        {:else if !browser || card === null}
            <PreviewPlaceholder size={PREVIEW_SIZE} />
        {:else}
            <ProjectPreview
                {card}
                name={false}
                action={() => goto(gallery.getLink())}
                size={PREVIEW_SIZE}
                link={gallery.getLink()}
            />
        {/if}
    </div>
    <div class="description">
        <Subheader compact
            ><Link to={gallery.getLink()}>{gallery.getName($locales)}</Link>
            <sup class="count"
                ><MarkupHTMLView
                    inline
                    markup={[(l) => l.ui.gallery.projects, countInputs]}
                /></sup
            >{#if characterCount > 0}<sup class="count"
                    ><MarkupHTMLView
                        inline
                        markup={[
                            (l) => l.ui.gallery.characters,
                            characterCountInputs,
                        ]}
                    /></sup
                >{/if}</Subheader
        >
        <MarkupHTMLView
            markup={description.length > 0
                ? description
                : (l) => l.ui.gallery.undescribed}
        />
    </div>
</div>

<style>
    .gallery {
        display: flex;
        flex-direction: row;
        flex-wrap: nowrap;
        margin-block-start: var(--wordplay-spacing-double);
        gap: var(--wordplay-spacing);
    }

    /* Subheader wraps on its own now, so only the break-anywhere half is
       still needed: a gallery name is user-entered and can be one long word. */
    .description > :global(h2) {
        overflow-wrap: anywhere;
    }

    .count {
        color: var(--wordplay-foreground);
        white-space: nowrap;
        /* Own margin rather than markup whitespace, since a card can carry two
           counts and the space between them must survive formatting. */
        margin-inline-start: var(--wordplay-spacing);
        font-size: var(--wordplay-small-font-size);
    }

    .previews {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--wordplay-spacing);
    }
</style>
