<script lang="ts">
    import { page } from '$app/state';
    import AddProject from '#components/app/AddProject.svelte';
    import CharacterPreview from '#components/app/CharacterPreview.svelte';
    import Link from '#components/app/Link.svelte';
    import Loading from '#components/app/Loading.svelte';
    import HeaderAndExplanation from '#components/app/HeaderAndExplanation.svelte';
    import Notice from '#components/app/Notice.svelte';
    import PageHeader from '#components/app/PageHeader.svelte';
    import PreviewPlaceholder from '#components/app/PreviewPlaceholder.svelte';
    import ProjectCardSet from '#components/app/ProjectCardSet.svelte';
    import Subheader from '#components/app/Subheader.svelte';
    import Tabbed from '#components/widgets/Tabbed.svelte';
    import Writing from '#components/app/Writing.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import { getUser, isAuthenticated } from '#components/project/Contexts.ts';
    import CreatorList from '#components/project/CreatorList.svelte';
    import Public from '#components/project/Public.svelte';
    import {
        characterVisibility,
        galleryVisibility,
    } from '#db/moderation/visibility.ts';
    import getResponsibility from '#db/moderation/responsibility.ts';
    import ReportButton from '#components/project/ReportButton.svelte';
    import { anonymizeContributors } from '#db/creators/attribution.ts';
    import GalleryModerationNotice from './GalleryModerationNotice.svelte';
    import ConfirmButton from '#components/widgets/ConfirmButton.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import Title from '#components/widgets/Title.svelte';
    import TextBox from '#components/widgets/TextBox.svelte';
    import TextField from '#components/widgets/TextField.svelte';
    import {
        CharactersDB,
        DB,
        authAttempted,
        disconnected,
        Galleries,
        LoadedProjects,
        locales,
    } from '#db/Database.ts';
    import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from '#db/limits.ts';
    import type Gallery from '#db/galleries/Gallery.ts';
    import type { GalleryFailure } from '#db/galleries/GalleryDatabase.svelte.ts';
    import type { GalleryPathResult } from '#db/galleries/resolveGalleryPath.ts';
    import findGalleryByPath, {
        foldGalleryPath,
    } from '#db/galleries/findGalleryByPath.ts';
    import GalleryPath from './GalleryPath.svelte';
    import {
        getClasses,
        type Class,
    } from '#db/teachers/TeacherDatabase.svelte.ts';
    import { accessTo, type ProjectCard } from '#db/projects/projectCard.ts';
    import type { ProjectCardsReader } from '#db/projects/ProjectCards.svelte.ts';
    import { getProjectLink } from '../../project/constants';
    import {
        bareCharacterName,
        type Character,
    } from '#db/characters/Character.ts';
    import { toClipboard } from '#components/editor/commands/Clipboard.ts';
    import Button from '#components/widgets/Button.svelte';
    import NewCharacterButton from '../../characters/NewCharacterButton.svelte';
    import {
        CANCEL_SYMBOL,
        CONFIRM_SYMBOL,
        EDIT_SYMBOL,
        PASTE_SYMBOL,
        REMIX_SYMBOL,
    } from '#parser/Symbols.ts';
    import HowToGalleryView from './howto/HowToGalleryView.svelte';
    import { localeGoto } from '#util/localeGoto.ts';

    const user = getUser();

    // The current gallery being viewed. Starts at null, to represent loading state.
    let gallery = $state<Gallery | null | undefined>(null);
    /** Why there's no gallery, when there isn't one, so the notice below says
     *  what actually happened instead of inferring it from connection state. */
    let failure = $state<GalleryFailure | undefined>(undefined);
    /** What the URL asked for: an ID, a vanity path, or a name this gallery
     *  used to answer to (#180). Which one it is, findByPath decides. */
    const gallerySegment: string | undefined = page.params.galleryid
        ? decodeURI(page.params.galleryid)
        : undefined;

    // When the page changes, get the gallery corresponding to what was asked for.
    $effect(() => {
        if (gallerySegment === undefined) {
            gallery = undefined;
            return;
        }

        // Re-run when the local cache hydrates, auth resolves, or the user's
        // gallery maps populate, so a gallery the user has access to resolves
        // from the cache (even offline) instead of flashing "not found".
        const hydrated = Galleries.hydrated;
        const authResolved = $authAttempted;
        // By path as well as by ID, since a curator's own gallery is the one
        // case the path queries cannot answer — they carry `public == true`.
        const known =
            Galleries.getKnown(gallerySegment) !== undefined ||
            Galleries.getKnownByPath(foldGalleryPath(gallerySegment)) !==
                undefined;

        if (known || (hydrated && authResolved)) {
            findGalleryByPath(Galleries, gallerySegment).then(receive);
        } else {
            // Still hydrating the cache or resolving auth — stay loading.
            gallery = null;
        }
    });

    function receive(result: GalleryPathResult) {
        gallery =
            result.kind === 'found' || result.kind === 'redirect'
                ? result.gallery
                : undefined;
        failure =
            result.kind === 'found' || result.kind === 'redirect'
                ? undefined
                : result.kind;
        // An older name still resolves, and then hands the reader the current
        // one. Replace so the name they arrived on doesn't sit in history
        // and send them back here when they press back.
        if (result.kind === 'redirect')
            localeGoto(result.to, { replace: true });
    }

    let classes = $state<Class[] | undefined>(undefined);
    $effect(() => {
        // Listing classes requires auth, and the list links to /teach pages
        // only members can open, so a signed-out visitor must not ask. $user is
        // undefined until auth resolves, so this waits rather than asking early.
        if (gallery && $user) {
            getClasses(gallery.getID()).then((matches) => (classes = matches));
        }
    });

    // let galleryUnsubscribe: Unsubscriber | undefined = undefined;
    // let pageUnsubscribe = page.subscribe((context) => {
    //     const gallerySegment = context
    //         ? decodeURI(context.params.galleryid)
    //         : undefined;
    //     if (gallerySegment && !(gallery && gallery.getID() === gallerySegment)) {
    //         // Unsubscribe from the previous gallery store.
    //         if (galleryUnsubscribe) galleryUnsubscribe();
    //         Galleries.getStore(gallerySegment).then((store) => {
    //             // Found a store? Subscribe to it, updating the gallery when it changes.
    //             if (store) {
    //                 galleryUnsubscribe = store.subscribe((gal) => {
    //                     gallery = gal;
    //                 });
    //             }
    //             // Not found? No gallery.
    //             else gallery = undefined;
    //         });
    //     } else gallery = undefined;
    // });

    // onDestroy(() => pageUnsubscribe());

    /** The reader of other people's project cards, once it has loaded. */
    let reader = $state<ProjectCardsReader | undefined>(undefined);

    /** The cards of a built-in gallery's examples, which are files, not documents. */
    let exampleCards = $state<ProjectCard[] | undefined>(undefined);

    // What the list is keyed on, as plain values: the gallery arrives as a
    // new object on every change to it, and listening again each time would
    // read every card again.
    let galleryID = $derived(gallery?.getID());
    let isExample = $derived(
        galleryID !== undefined &&
            Galleries.getExampleGalleries().some(
                (example) => example.getID() === galleryID,
            ),
    );
    let access = $derived(
        gallery
            ? accessTo(gallery.getCurators(), $user?.uid ?? null)
            : undefined,
    );
    let exampleIDs = $derived(
        isExample && gallery ? gallery.getProjects().join(' ') : '',
    );

    /**
     * The projects in this gallery, as their cards: what a tile shows, without
     * the code. Read by each card's own `gallery` field, like the characters
     * below, and only while this page is showing them. Undefined until the
     * first answer.
     */
    let listed: ProjectCard[] | undefined = $derived(
        isExample
            ? exampleCards
            : reader !== undefined &&
                galleryID !== undefined &&
                reader.settled.has(galleryID)
              ? reader.inGallery(galleryID)
              : undefined,
    );

    /**
     * With this account's own projects in the gallery. A member's question
     * leaves out every project restricted to curators, their own included,
     * so one a student restricted vanished from the gallery for them.
     */
    let cards: ProjectCard[] | undefined = $derived.by(() => {
        if (listed === undefined || isExample) return listed;
        const shown = new Set(listed.map((card) => card.id));
        const own = ($LoadedProjects?.allEditableProjects ?? [])
            .filter(
                (project) =>
                    project.getGallery() === galleryID &&
                    !shown.has(project.getID()),
            )
            .map((project) => project.getCard());
        return own.length === 0 ? listed : [...listed, ...own];
    });

    /**
     * The characters shared in this gallery (#822).
     *
     * Read from the character cache by each character's own `gallery` field,
     * NOT from the gallery document's `characters` array. The character
     * document is the source of truth for membership — the array is the index
     * built from it — and the two are written in one batch but arrive
     * separately, so a share made a moment ago shows straight away instead of
     * waiting for the gallery document to come back. It's derived rather than
     * held in state because sharing updates a character the cache already
     * holds, so nothing about the cache's *size* changes.
     */
    let characters: Character[] | undefined = $derived(
        gallery
            ? CharactersDB.getGalleryCharacters(
                  gallery.getID(),
                  $locales.getLanguages(),
              )
            : undefined,
    );

    /** The project behind a card, for the actions that need its code. */
    async function projectOf(card: ProjectCard) {
        return (await DB.loadProjects()).get(card.id);
    }

    let name = $derived(gallery?.getName($locales));
    let description = $derived(gallery?.getDescription($locales));
    let editable = $derived(
        gallery
            ? isAuthenticated($user) &&
                  gallery.getCurators().includes($user.uid)
            : false,
    );
    /**
     * Whether to show the people here by their whole handle or by four characters
     * of it (#906).
     *
     * One question, asked once: attribution follows visibility, the same rule
     * `getResponsibility` applies to review. A public gallery grants a visitor read
     * on everything it holds, so its curators, its creators, and the authors of the
     * projects in it are all named — which is what the public galleries listing has
     * always done and this page did not.
     */
    let credit = $derived(
        gallery === undefined || gallery === null
            ? true
            : anonymizeContributors(galleryVisibility(gallery), editable),
    );

    let projectsEditable = $derived(
        isAuthenticated($user) &&
            !!gallery &&
            (gallery.hasCurator($user.uid) || gallery.hasCreator($user.uid)),
    );

    let addable = $derived(
        gallery && $user ? gallery.getCreators().includes($user.uid) : false,
    );
    // Listen to the gallery's cards for as long as this page shows them.
    $effect(() => {
        if (galleryID === undefined || access === undefined) return;
        const id = galleryID;
        const how = access;
        const uid = $user?.uid ?? null;
        let cancelled = false;
        if (isExample) {
            const ids = exampleIDs.length === 0 ? [] : exampleIDs.split(' ');
            DB.loadProjects()
                .then((projects) =>
                    Promise.all(ids.map((example) => projects.get(example))),
                )
                .then((examples) => {
                    if (cancelled) return;
                    exampleCards = examples
                        .filter((example) => example !== undefined)
                        .map((example) => example.getCard());
                });
            return () => {
                cancelled = true;
            };
        }
        let stop: (() => void) | undefined = undefined;
        import('#db/projects/ProjectCards.svelte.ts').then(
            ({ ProjectCards }) => {
                if (cancelled) return;
                reader = ProjectCards;
                stop = ProjectCards.watch(id, how, uid);
            },
        );
        return () => {
            cancelled = true;
            stop?.();
        };
    });

    // Pull in any of this gallery's characters the cache doesn't hold. A
    // member's chunk listener streams them, but a visitor to a public gallery
    // has no listener at all, so the ones they can read have to be fetched.
    // getByID caches both a hit and a miss, so this never re-asks.
    $effect(() => {
        if (!gallery) return;
        for (const characterID of gallery.getCharacters())
            if (CharactersDB.byID.get(characterID) === undefined)
                void CharactersDB.getByID(characterID);
    });

    /** Which settings tab is showing; see `ui.gallery.tab`. Creators first:
     *  who may add work here is the setting a curator changes most. */
    let settingsTab = $state(0);

    /** The character whose reference was just copied, so its button can
     *  confirm. One at a time, since only one press is ever the latest. */
    let copiedCharacter = $state<string | undefined>(undefined);

    /** Put `@username/Name` on the clipboard, which is how a character is
     *  reused: paste it into a text literal in your own project. */
    function copyReference(character: Character) {
        copiedCharacter = undefined;
        toClipboard(`@${character.name}`);
        // Re-show the tick when the same button is pressed twice.
        setTimeout(() => (copiedCharacter = character.id), 100);
    }

    /** Whether to offer to have this character reviewed: only to someone
     *  signed in who didn't make it, and only where somebody is responsible
     *  for reviewing it — the server decides that from its visibility, so this
     *  asks the same question with the same function. */
    function reportable(character: Character) {
        return (
            isAuthenticated($user) &&
            character.owner !== $user.uid &&
            getResponsibility(
                characterVisibility(character, gallery ?? undefined),
            ).kind !== 'none'
        );
    }

    /** Whether the signed-in creator may edit this character themselves. */
    function canEditCharacter(character: Character) {
        return (
            isAuthenticated($user) &&
            (character.owner === $user.uid ||
                character.collaborators.includes($user.uid))
        );
    }
</script>

<!-- Outside the loading branch, so the document always has a title: axe's
     document-title rule fails a page that has none, and this route had none in
     any state. Named for the section plus this gallery, the way the character
     editor titles itself. -->
<Title
    text={(l) => l.ui.page.galleries.header}
    subtitle={gallery ? gallery.getName($locales) : undefined}
/>

{#snippet addProject()}
    <AddProject
        inline
        add={async (template) => {
            if (gallery) {
                const newProjectID = (await DB.loadProjects()).copy(
                    template,
                    $user?.uid ?? null,
                    gallery.getID(),
                );
                Galleries.edit(gallery.withProject(newProjectID));
                localeGoto(`/project/${newProjectID}`);
            }
        }}
    />
{/snippet}

{#snippet addCharacter()}
    {#if gallery}<NewCharacterButton inline gallery={gallery.getID()} />{/if}
{/snippet}

{#if gallery === null}
    <Loading />
{:else}
    <Writing wide>
        {#if gallery === undefined}
            <!-- The lookup reports which of these happened, so a read that
                 timed out no longer misreports an accessible gallery as
                 nonexistent. -->
            <PageHeader />
            <Notice
                text={(l) =>
                    failure === 'unreachable'
                        ? l.ui.gallery.error.unreachable
                        : l.ui.gallery.error.unknown}
            />
        {:else}
            <PageHeader wrap
                >{#snippet title()}{#if editable}<TextField
                            id="gallery-name"
                            text={name ?? ''}
                            description={(l) =>
                                l.ui.gallery.field.name.description}
                            placeholder={(l) =>
                                l.ui.gallery.field.name.placeholder}
                            max="100%"
                            maxlength={MAX_NAME_LENGTH}
                            done={(text) =>
                                gallery
                                    ? Galleries.edit(
                                          gallery.withName(
                                              text,
                                              $locales.getLocale(),
                                          ),
                                      )
                                    : undefined}
                        />{:else if name}{name}{:else}<LocalizedText
                            path={(l) => l.ui.gallery.field.name.placeholder}
                        />{/if}{/snippet}</PageHeader
            >
            <!-- Held clear of the header: its rotation dips the name field's
                 underline into whatever sits right below it. -->
            <div class="description">
                {#if !editable}<MarkupHTMLView
                        markup={description
                            ? description.split('\n').join('\n\n')
                            : (l) => l.ui.gallery.field.description.placeholder}
                    />{:else}
                    <TextBox
                        id="gallery-description"
                        text={description ?? ''}
                        maxlength={MAX_DESCRIPTION_LENGTH}
                        description={(l) =>
                            l.ui.gallery.field.description.description}
                        placeholder={(l) =>
                            l.ui.gallery.field.description.placeholder}
                        done={(text) =>
                            gallery
                                ? Galleries.edit(
                                      gallery.withDescription(
                                          text,
                                          $locales.getLocale(),
                                      ),
                                  )
                                : undefined}
                    />
                {/if}
            </div>

            <HeaderAndExplanation
                text={(l) => l.ui.gallery.subheader.projects}
                sub
                controls={editable || addable ? addProject : undefined}
            />

            {#if cards}
                <ProjectCardSet
                    set={cards}
                    anonymize={credit}
                    showCollaborators={projectsEditable}
                    edit={projectsEditable
                        ? {
                              description: (l) =>
                                  l.ui.page.projects.button.editproject,
                              action: (card) =>
                                  localeGoto(getProjectLink(card.id, false)),
                              label: EDIT_SYMBOL,
                          }
                        : {
                              description: (l) =>
                                  l.ui.page.projects.button.viewproject,
                              action: (card) =>
                                  localeGoto(getProjectLink(card.id, false)),
                              label: '👁️',
                          }}
                    copy={{
                        description: (l) => l.ui.project.button.remix.tip,
                        action: async (card) => {
                            const project = await projectOf(card);
                            if (project !== undefined)
                                localeGoto(
                                    (await DB.loadProjects())
                                        .remix(project)
                                        .getLink(false),
                                );
                        },
                        label: REMIX_SYMBOL,
                    }}
                    remove={(card) => {
                        return editable
                            ? {
                                  prompt: (l) =>
                                      l.ui.gallery.confirm.remove.prompt,
                                  description: (l) =>
                                      l.ui.gallery.confirm.remove.description,

                                  action: async () => {
                                      const project = await projectOf(card);
                                      if (gallery && project !== undefined)
                                          Galleries.removeProject(
                                              project,
                                              gallery.getID(),
                                          );
                                  },
                                  label: CANCEL_SYMBOL,
                              }
                            : false;
                    }}
                />
            {:else}
                <PreviewPlaceholder />
            {/if}

            <!-- Characters shared here (#822). Shown to members always, so
                 they have somewhere to add one; to everyone else only when
                 there is something to see. -->
            {#if projectsEditable || (characters && characters.length > 0)}
                <HeaderAndExplanation
                    text={(l) => l.ui.gallery.subheader.characters}
                    sub
                    controls={editable || addable ? addCharacter : undefined}
                />

                {#if characters}
                    <div class="characters">
                        {#each characters as character (character.id)}
                            <CharacterPreview {character}>
                                {#snippet controls()}
                                    {#if canEditCharacter(character)}
                                        <Button
                                            tip={(l) =>
                                                l.ui.gallery.button
                                                    .editcharacter}
                                            icon={EDIT_SYMBOL}
                                            background
                                            action={() =>
                                                localeGoto(
                                                    `/character/${character.id}`,
                                                )}
                                        ></Button>
                                    {/if}
                                    <Button
                                        tip={(l) =>
                                            l.ui.page.characters.button.copy}
                                        icon={REMIX_SYMBOL}
                                        background
                                        action={async () => {
                                            const id =
                                                await CharactersDB.copy(
                                                    character,
                                                );
                                            if (id)
                                                localeGoto(`/character/${id}`);
                                        }}
                                    ></Button>
                                    <Button
                                        tip={copiedCharacter === character.id
                                            ? (l) => l.ui.gallery.button.copied
                                            : (l) =>
                                                  l.ui.gallery.button
                                                      .copyreference}
                                        icon={copiedCharacter === character.id
                                            ? CONFIRM_SYMBOL
                                            : PASTE_SYMBOL}
                                        background
                                        action={() => copyReference(character)}
                                    ></Button>
                                    <!-- Someone else's drawing, in a space
                                         with other people in it, is the one
                                         case where there is anyone to ask
                                         (#1236). Responsibility is derived
                                         server-side from what the character
                                         can reach; this only offers to ask. -->
                                    {#if reportable(character)}
                                        <ReportButton
                                            kind="character"
                                            subject={character.id}
                                            name={bareCharacterName(character)}
                                        />
                                    {/if}
                                    {#if editable}
                                        <ConfirmButton
                                            tip={(l) =>
                                                l.ui.gallery.confirm
                                                    .removecharacter
                                                    .description}
                                            prompt={(l) =>
                                                l.ui.gallery.confirm
                                                    .removecharacter.prompt}
                                            icon={CANCEL_SYMBOL}
                                            background
                                            enabled={!$disconnected}
                                            action={() =>
                                                gallery
                                                    ? Galleries.removeCharacter(
                                                          character,
                                                          gallery.getID(),
                                                      )
                                                    : undefined}
                                        ></ConfirmButton>
                                    {/if}
                                {/snippet}
                            </CharacterPreview>
                        {/each}
                    </div>
                {:else}
                    <PreviewPlaceholder />
                {/if}
            {/if}

            {#if classes && classes.length > 0}
                <HeaderAndExplanation
                    text={(l) => l.ui.gallery.subheader.classes}
                    sub
                />

                <ul>
                    {#each classes as classy}
                        <li
                            ><Link to="/teach/class/{classy.id}"
                                >{classy.name}</Link
                            ></li
                        >
                    {/each}
                </ul>
            {/if}

            {#if !gallery.isBuiltIn()}
                <Subheader text={(l) => l.ui.howto.galleryView.header}
                ></Subheader>
                <MarkupHTMLView markup={(l) => l.ui.howto.galleryView.prompt} />
                <HowToGalleryView {gallery} {projectsEditable} />
            {/if}

            <!-- Who may add work here, who manages it, who can see it, and
                 whether it exists are settings rather than content, so they
                 sit together at the end in tabs instead of four more sections
                 competing with the projects and characters above. Visibility
                 and delete are the curator's alone, so they're omitted rather
                 than disabled for anyone else. -->
            {#if editable || gallery.getCreators().length > 0 || gallery.getCurators().length > 0}
                <!-- Captured because a snippet body is its own scope, so the
                     narrowing that made `gallery` non-null out here doesn't
                     reach inside the panels below. -->
                {@const settings = gallery}
                <div class="settings">
                    <Tabbed
                        id="gallery-settings-tabs"
                        tabs={(l) => l.ui.gallery.tab}
                        choice={settingsTab}
                        select={(choice) => (settingsTab = choice)}
                        omit={editable ? [] : [2, 3]}
                    >
                        {#snippet children()}
                            <!-- No headers in any panel: the tab already names it. -->
                            {#if settingsTab === 0}
                                <MarkupHTMLView
                                    markup={(l) =>
                                        l.ui.gallery.subheader.creators
                                            .explanation}
                                />
                                <CreatorList
                                    id="creator-to-add"
                                    anonymize={credit}
                                    uids={settings.getCreators()}
                                    {editable}
                                    add={(userID) =>
                                        settings
                                            ? Galleries.edit(
                                                  settings.withCreator(userID),
                                              )
                                            : undefined}
                                    remove={(userID) =>
                                        settings
                                            ? Galleries.removeCreator(
                                                  settings,
                                                  userID,
                                              )
                                            : undefined}
                                    removable={() => true}
                                />
                            {:else if settingsTab === 1}
                                <MarkupHTMLView
                                    markup={(l) =>
                                        l.ui.gallery.subheader.curators
                                            .explanation}
                                />
                                <CreatorList
                                    id="curator-to-add"
                                    uids={settings.getCurators()}
                                    anonymize={credit}
                                    {editable}
                                    add={(userID) =>
                                        settings
                                            ? Galleries.edit(
                                                  settings.withCurator(userID),
                                              )
                                            : undefined}
                                    remove={(userID) =>
                                        settings
                                            ? Galleries.removeCurator(
                                                  settings,
                                                  userID,
                                              )
                                            : undefined}
                                    removable={(uid) =>
                                        settings
                                            ? settings.getCurators().length >
                                                  0 &&
                                              $user !== null &&
                                              $user !== undefined &&
                                              $user.uid !== uid
                                            : false}
                                />
                            {:else if settingsTab === 2}
                                <Public
                                    isPublic={settings.isPublic()}
                                    header={false}
                                    set={(choice) => {
                                        settings
                                            ? Galleries.edit(
                                                  settings.asPublic(
                                                      choice === 1,
                                                  ),
                                              )
                                            : undefined;
                                    }}
                                    visibility={galleryVisibility(settings)}
                                />
                                <!-- Below the control, not above it: where a
                                 gallery stands with the moderators is the
                                 consequence of the choice made right here. -->
                                <GalleryModerationNotice gallery={settings} />
                                {#if settings.isListed()}
                                    <GalleryPath gallery={settings} />
                                {:else}
                                    <!-- Said rather than hidden: a curator who
                                     can't find where to name their gallery
                                     needs to know what has to happen first. -->
                                    <MarkupHTMLView
                                        markup={(l) =>
                                            l.ui.gallery.path.unavailable}
                                    />
                                {/if}
                            {:else}
                                <MarkupHTMLView
                                    markup={(l) =>
                                        l.ui.gallery.subheader.delete
                                            .explanation}
                                />
                                <p>
                                    <ConfirmButton
                                        background
                                        tip={(l) =>
                                            l.ui.gallery.confirm.delete
                                                .description}
                                        prompt={(l) =>
                                            l.ui.gallery.confirm.delete.prompt}
                                        enabled={!$disconnected}
                                        action={async () => {
                                            if (settings) {
                                                await Galleries.delete(
                                                    settings,
                                                );
                                                localeGoto('/galleries');
                                            }
                                        }}
                                        label={(l) =>
                                            l.ui.gallery.confirm.delete.prompt}
                                    />
                                </p>
                            {/if}
                        {/snippet}
                    </Tabbed>
                </div>
            {/if}
        {/if}
    </Writing>
{/if}

<style>
    .description {
        margin-block-start: var(--wordplay-spacing);
    }

    /* Settings follow the last content section, so they need the space above
       them that a section header gives itself. */
    .settings {
        /* scale: the space a section header gives itself, as the comment above says — so it is the header's em, not a chrome step. */
        margin-block-start: 1.5em;
    }

    /* A grid rather than the wrapping flex the characters page uses: a class
       gallery holds many more drawings than one creator's page does, and a
       grid keeps their inline-start aligned across rows the way
       ProjectPreviewSet does for projects. */
    .characters {
        width: 100%;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
        column-gap: var(--wordplay-spacing-double);
        row-gap: var(--wordplay-spacing-double);
        align-items: start;
        justify-items: start;
    }
</style>
