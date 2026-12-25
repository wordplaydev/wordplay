<script lang="ts">
    import { browser } from '$app/env';
    import { page } from '$app/state';
    import Loading from '#components/app/Loading.svelte';
    import Notice from '#components/app/Notice.svelte';
    import Page from '#components/app/Page.svelte';
    import {
        getUser,
        isAuthenticated,
        setConceptPath,
        setProject,
    } from '#components/project/Contexts.ts';
    import ProjectView from '#components/project/ProjectView.svelte';
    import { DB, Galleries, locales } from '#db/Database.ts';
    import { ExamplePrefix } from '../../../../examples/examples';
    import { Projects } from '#db/projects/Projects.ts';
    import type Project from '#db/projects/Project.ts';
    import { untrack, onMount } from 'svelte';
    import { writable } from 'svelte/store';
    import Writing from '#components/app/Writing.svelte';
    import Title from '#components/widgets/Title.svelte';

    let user = getUser();

    /** True if we're async loading the project, as opposed to getting it from the browser cache. */
    let loading = $state(true);
    let error = $state(false);

    /** The project is set either by an effect on load or changes to the project history map in the database. **/
    let project: Project | undefined = $state(undefined);

    let projectID = $derived(
        page.params.projectid === undefined
            ? undefined
            : decodeURI(page.params.projectid),
    );

    /** Which load is current; a superseded load's result is dropped rather
     *  than clobbering a newer one's. The locale dependency below is what made
     *  two loads overlap: on a cold visit the store still holds the default
     *  locale when the first run fires, and the URL's locale lands moments
     *  later — the first (English) result resolving last showed the master
     *  over the translation. */
    let loadGeneration = 0;

    // If the page params change, load the project explicitly, rather than waiting for the database to load it.
    $effect(() => {
        // An example is served in the viewer's chosen locales (#1310), and the
        // database evicts its cached copy when those change — but nothing else
        // re-reads it, since the languages dialog changes the store without
        // navigating. So an open example also depends on the locales. A
        // creator project's content never depends on the viewer's locales
        // (#1246), so only the page params matter for it.
        if (projectID?.startsWith(ExamplePrefix)) void $locales;
        if (page && browser && projectID) {
            // Set loading feedback.
            loading = true;

            // We don't track this since we only want to depend on the page
            untrack(() => {
                const generation = ++loadGeneration;
                // Async load the project from the database.
                Projects.get(projectID)
                    .then((proj) => {
                        if (generation !== loadGeneration) return;
                        // Remember that we're done loading and there's no error.
                        loading = false;
                        error = false;

                        // Update the project. If it is being edited here it
                        // may have moved on while this load was in flight, and
                        // showing the loaded copy would put the next keystroke
                        // on top of code older than what was just typed.
                        project =
                            Projects.getHistory(projectID)?.getCurrent() ??
                            proj;
                    })
                    .catch(() => {
                        if (generation !== loadGeneration) return;
                        loading = false;
                        error = true;
                    });
            });
        }
    });

    // Whenever the project history changes, update the project. This relies
    // on Svelte 5's deep reactivity, as the history map and history state are reactive.

    let history = $derived(
        projectID ? Projects.getHistory(projectID) : undefined,
    );

    // When history's current value changes, update the project. This is super important: it enables feedback
    // after each edit of a project!
    $effect(() => {
        project = history?.getCurrent();
    });

    // A project this account only reads has no history, so listen to its one
    // document while it is open: a teacher watching a student's project sees
    // each save. Keyed on whether there is something to follow, not on the
    // project, which is a new object at each save.
    let following = $derived(
        browser && history === undefined && project !== undefined
            ? projectID
            : undefined,
    );
    $effect(() => {
        if (following !== undefined) return Projects.follow(following);
    });

    // Take a copy that arrived only when its code or name changed, since a
    // new project restarts the program on stage.
    let reading = $derived(
        projectID && history === undefined
            ? Projects.readonlyProjects.get(projectID)
            : undefined,
    );
    $effect(() => {
        const arrived = reading;
        if (arrived === undefined) return;
        untrack(() => {
            if (project !== undefined && !arrived.equals(project))
                project = arrived;
        });
    });

    // Check if the project is editable by the current user.
    let editable = $derived.by(() => {
        if (project === undefined) return false;
        return (
            // Locally editing
            (!isAuthenticated($user) && history !== undefined) ||
            // Held locally with no owner yet: editable whatever auth says, since
            // whoever holds it is who `ProjectsDatabase.persist()` will claim it
            // for. Without this, a project created before auth resolves flips
            // read-only the moment it does, silently dropping keystrokes until
            // the next save claims it.
            (history !== undefined && !project.hasOwner()) ||
            // Logged in and a contributor. A curator of its gallery reads it
            // and may comment, but the project is its makers' to change.
            (isAuthenticated($user) &&
                history !== undefined &&
                project.hasContributor($user.uid))
        );
    });

    // A project context store for children
    let projectContext = writable<Project | undefined>(undefined);
    setProject(projectContext);

    // When the project changes, set the project context fo children.
    $effect(() => {
        projectContext.set(project);
    });

    // Create a concept path for children
    setConceptPath(writable([]));

    // determine if the user is a commenter
    let isCommenter = $derived.by(() => {
        if (project === undefined) return false;
        if (!isAuthenticated($user)) return false;
        if (project.hasCommenter($user.uid)) return true;
        // A curator of the project's gallery may comment on what is in it,
        // which is how a teacher gives feedback without being able to edit.
        const gallery = project.getGallery();
        return (
            gallery !== null &&
            (Galleries.accessibleGalleries
                .get(gallery)
                ?.hasCurator($user.uid) ??
                false)
        );
    });

    // This page reads projects straight away, so ask for them rather than
    // waiting for the layout's idle warm-up.
    onMount(() => void DB.startProjectWork());
</script>

{#if project}
    <!-- The project view fills the page and scrolls its own tiles, so the page's
         scroller would only ever be a way to pan the whole layout out of view. -->
    <Page scroll={false}>
        <!-- When the project ID changes, create a fresh project view. -->
        {#key project.getID()}
            <ProjectView
                {project}
                {editable}
                warn={!editable}
                {isCommenter}
                persistMode
            />
        {/key}
    </Page>
{:else if loading}
    <!-- ProjectView owns the title once there's a project to name, so these two
         states had none at all — and nothing else sets one, so a cold load of a
         slow or bad project URL left the document untitled. -->
    <Title text={(l) => l.ui.project.label} />
    <Loading />
{:else if page.params.projectid || error}
    <Title text={(l) => l.ui.project.label} />
    <Writing><Notice text={(l) => l.ui.project.error.unknown} /></Writing>
{/if}
