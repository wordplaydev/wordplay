<script lang="ts">
    import { keysOf } from '#util/nullable.ts';
    import HeaderAndExplanation from '#components/app/HeaderAndExplanation.svelte';
    import Notice from '#components/app/Notice.svelte';
    import Spinning from '#components/app/Spinning.svelte';
    import Link from '#components/app/Link.svelte';
    import Nested from '#components/app/Nested.svelte';
    import Subheader from '#components/app/Subheader.svelte';
    import TutorialHighlight from '#components/app/TutorialHighlight.svelte';
    import {
        canRecycleDraggedNode,
        getConceptGroups,
        getPurposeIcons,
        recycleDraggedNode,
    } from '#components/concepts/conceptGroups.ts';
    import ConceptGroupView from '#components/concepts/ConceptGroupView.svelte';
    import ConceptPreview from '#components/concepts/ConceptPreview.svelte';
    import ConceptsView from '#components/concepts/ConceptsView.svelte';
    import ConceptView from '#components/concepts/ConceptView.svelte';
    import FunctionConceptView from '#components/concepts/FunctionConceptView.svelte';
    import GlossaryEntry from '#components/concepts/GlossaryEntry.svelte';
    import GlossaryView from '#components/concepts/GlossaryView.svelte';
    import {
        currentSearch,
        navigateSection,
        popTo,
        reconcileSearch,
        sameHistory,
        currentConcept as topConcept,
        DefaultMode,
        locationOf,
        ModeIcons,
        Modes,
    } from '#components/concepts/GuideHistory.ts';
    import HowConceptView from '#components/concepts/HowConceptView.svelte';
    import NodeConceptView from '#components/concepts/NodeConceptView.svelte';
    import placeLabel from '#components/concepts/placeLabel.ts';
    import StreamConceptView from '#components/concepts/StreamConceptView.svelte';
    import StructureConceptView from '#components/concepts/StructureConceptView.svelte';
    import {
        getConceptIndex,
        getConceptPath,
        getDragged,
        getUser,
        setTinkerable,
        type ConceptPath,
    } from '#components/project/Contexts.ts';
    import getScrollParent from '#components/util/getScrollParent.ts';
    import Button from '#components/widgets/Button.svelte';
    import LocalizedText from '#components/widgets/LocalizedText.svelte';
    import Mode from '#components/widgets/Mode.svelte';
    import Note from '#components/widgets/Note.svelte';
    import Tabbed from '#components/widgets/Tabbed.svelte';
    import TextField from '#components/widgets/TextField.svelte';
    import BindConcept from '#concepts/BindConcept.ts';
    import type Concept from '#concepts/Concept.ts';
    import ConversionConcept from '#concepts/ConversionConcept.ts';
    import FunctionConcept from '#concepts/FunctionConcept.ts';
    import GalleryHowConcept from '#concepts/GalleryHowConcept.ts';
    import HowConcept from '#concepts/HowConcept.ts';
    import type HowTo from '#concepts/HowTo.ts';
    import { HowToCategories } from '#concepts/HowTo.ts';
    import NodeConcept from '#concepts/NodeConcept.ts';
    import { Purpose, type PurposeType } from '#concepts/Purpose.ts';
    import StreamConcept from '#concepts/StreamConcept.ts';
    import StructureConcept from '#concepts/StructureConcept.ts';
    import KitPreview from '#components/app/KitPreview.svelte';
    import KitKindFilter from '#components/concepts/KitKindFilter.svelte';
    import MarkupHTMLView from '#components/concepts/MarkupHTMLView.svelte';
    import { DB, Galleries, HowTos, Locales, locales } from '#db/Database.ts';
    import type Gallery from '#db/galleries/Gallery.ts';
    import GalleryHowTo from '#db/howtos/HowToDatabase.svelte.ts';
    import type { SerializedKit } from '#db/kits/Kit.ts';
    import { appendKits, type KitCursor } from '#db/kits/kitPaging.ts';
    import type Project from '#db/projects/Project.ts';
    import { buildGlossarySearch } from '#locale/glossarySearch.ts';
    import ConceptLink from '#nodes/ConceptLink.ts';
    import type Node from '#nodes/Node.ts';
    import { HOME_SYMBOL, SEARCH_SYMBOL } from '#parser/Symbols.ts';
    import { withMonoEmoji } from '#unicode/emoji.ts';
    import { debounced } from '#util/debounce.svelte.ts';
    import { searchItems } from '#util/search.ts';
    import { tick, untrack } from 'svelte';
    import { get } from 'svelte/store';
    import HowToConceptView from './HowToConceptView.svelte';

    // Examples in the guide offer to open as an editable scratch project
    // (#1044). Set here rather than in the standalone route so it covers the
    // guide wherever it renders — its own page and the project's docs tile —
    // while leaving out the how-to authoring form and tutorial dialogue, where
    // a second copy of the code would only be a distraction.
    setTinkerable(true);

    interface Props {
        project: Project;
        standalone: boolean;
        collapse?: boolean;
        /** Two-way bound search query. The standalone guide binds this to sync it
         *  to the URL; embedded uses leave it unbound (it's local state). */
        query?: string;
        /** Two-way bound browsing location, bound by hosts that persist it to the
         *  URL: the section (code vs how-to), the code section's concept type, and
         *  the how-to filter. Unbound uses keep them as local state. */
        mode?: (typeof Modes)[number];
        purpose?: PurposeType;
        galleryOnly?: boolean;
        /**
         * The how-tos the guide lists for everyone (#906), which only the standalone
         * guide fetches. Left empty elsewhere on purpose: an extra query on every
         * project open, for a docs tile whose how-to section is already scoped to the
         * project's gallery, is not worth it.
         */
        community?: GalleryHowTo[];
    }

    let {
        project,
        standalone,
        collapse = false,
        query = $bindable(''),
        mode = $bindable(DefaultMode),
        purpose = $bindable(Purpose.Outputs),
        galleryOnly = $bindable(false),
        community = [],
    }: Props = $props();

    let view: HTMLElement | undefined = $state();

    const user = getUser();

    /**
     * The palette is hybrid documentation/drag and drop palette, organized by types.
     * Each type has a dedicated page that lists 1) language constructs associated with the type,
     * 2) functions on the type. It includes any creator-defined types and borrowed types in the active project.
     */

    let indexContext = getConceptIndex();
    let index = $derived(indexContext?.index);

    let path = getConceptPath();
    let dragged = getDragged();

    /** A debounced copy of {@link query} that the search runs against, so fast
     *  typing doesn't trigger a full search on every keystroke. */
    const debouncedQuery = debounced(() => query);

    /** Fewest characters that actually run a search; shorter queries show a
     *  "keep typing" prompt instead. */
    const MIN_QUERY_LENGTH = 3;

    /** True when the top of the navigation history is a search location: we show the
     *  search results and hide the browsing controls. The search box and the search
     *  location are kept in sync by the two effects below. */
    let searchActive = $derived(currentSearch($path) !== undefined);

    /** The current concept, when the top of the history is a concept. */
    let currentConcept = $derived(topConcept($path));

    let viewWidth: number = $state(0);
    let viewHeight: number = $state(0);
    let row = $derived(viewWidth > viewHeight);

    async function scrollToTop() {
        // Wait for everything to render
        await tick();
        // Scroll to the top of the containing viewport.
        if (view) {
            const scroll = getScrollParent(view);
            if (scroll) scroll.scrollTop = 0;
        }
    }

    /** How many search results to render per page. Results are lazily revealed
     *  as the user scrolls so a large result set doesn't cause rendering lag. */
    const RESULTS_PAGE = 25;
    let resultLimit = $state(RESULTS_PAGE);
    /** Sentinel at the end of the rendered results; when it scrolls into view we
     *  reveal another page. */
    let resultsSentinel = $state<HTMLElement>();

    // Reset the visible window whenever the result set changes (a new query).
    $effect(() => {
        void results;
        resultLimit = RESULTS_PAGE;
    });

    // Reveal more as the sentinel approaches the viewport: more concept results, which
    // are already in hand, and the next page of kits, which is not.
    $effect(() => {
        const sentinel = resultsSentinel;
        // Guard on `instanceof HTMLElement`, not `=== undefined`: Svelte sets a
        // `bind:this` to null (not undefined) when its element unmounts, which can
        // happen mid-layout in the embedded guide. getScrollParent/observe would
        // then throw "parameter 1 is not of type 'Element'".
        if (
            !(sentinel instanceof HTMLElement) ||
            !(view instanceof HTMLElement)
        )
            return;
        // Nothing about the page is read here on purpose: the callback reads it live, and
        // depending on it would rebuild the observer per landed page — which fires an
        // immediate callback for an already-intersecting sentinel, asking for the next
        // page, and so on until the whole registry is loaded without anyone scrolling.
        const observer = new IntersectionObserver(
            (entries) => {
                if (!entries.some((e) => e.isIntersecting)) return;
                if (results !== undefined && resultLimit < results.length)
                    resultLimit = Math.min(
                        resultLimit + RESULTS_PAGE,
                        results.length,
                    );
                // One crossing asks for one page: without the in-flight guard a slow
                // answer means several requests for the same cursor.
                if (
                    kits !== undefined &&
                    !kitsExhausted &&
                    !kitsLoading &&
                    kitCursor !== undefined
                )
                    void askKits(kitGeneration, kitCursor);
            },
            { root: getScrollParent(view) ?? null, rootMargin: '400px' },
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    });

    // Keep a cache of the how tos for the current language.
    let howTos = $state<HowTo[] | undefined>(undefined);
    $effect(() => {
        if (howTos === undefined)
            Locales.loadHowTos($locales.getLocaleString()).then((loaded) => {
                howTos = loaded;
            });
    });

    // get the user generated how-tos that are in a gallery, if the gallery exists
    // `galleryOnly` (whether to show only the project gallery's how-tos) is a
    // bound prop so hosts can restore it from the URL; the toggle only appears in
    // the embedded guide with a gallery, so unbound (standalone) uses keep false.

    let galleryID: string | null = $derived(project.getGallery());

    // Re-derive the how-to filter default when the project's gallery actually
    // changes while the guide is open. The first run only records the gallery (no
    // re-derive), so a value the host restored from the URL survives load.
    let lastGallery: string | null | undefined;
    let galleryTracked = false;
    $effect(() => {
        const currentGallery = project.getGallery();
        if (!galleryTracked) {
            galleryTracked = true;
            lastGallery = currentGallery;
        } else if (currentGallery !== lastGallery) {
            lastGallery = currentGallery;
            galleryOnly = currentGallery == null && !standalone;
        }
    });
    let gallery: Gallery | undefined = $state(undefined);
    let galleryHowTos: GalleryHowTo[] = $derived.by(() => {
        if (gallery === undefined) return [];
        return HowTos.howTosInGallery(gallery.getID()).filter((ht) =>
            ht.isPublished(),
        );
    });
    $effect(() => {
        if (galleryID) {
            Galleries.get(galleryID).then((gal) => {
                // Found a store? Subscribe to it, updating the gallery when it changes.
                if (gal) gallery = gal;
                // Not found? No gallery.
                else gallery = undefined;
            });
        }
    });

    // One shared subscription rather than a fetch per surface: the docs tile,
    // the project view and the gallery page all show the same how-tos.
    // Keyed on the id, never the gallery object: each snapshot the watch
    // receives is written into `publicGalleries`, which re-resolves `gallery`
    // to a new instance — so an effect that depended on the instance would tear
    // its own subscription down and start another on every snapshot, and never
    // live long enough to deliver one.
    let watchedGalleryID = $derived.by(() =>
        gallery === undefined ? undefined : gallery.getID(),
    );
    // `untrack`, because acquiring the watch reads the gallery maps to decide
    // what to subscribe to — and the watch then writes each snapshot back into
    // `publicGalleries`. Tracked, those reads make the effect depend on its own
    // output: it tears its subscription down and starts another on every
    // snapshot, thousands of times a second, and never lives long enough to
    // deliver one.
    $effect(() => {
        const id = watchedGalleryID;
        if (id === undefined) return;
        return untrack(() => Galleries.watchPublic(id));
    });

    let allBookmarks: GalleryHowTo[] = $derived(
        HowTos.allAccessiblePublishedHowTos.filter((ht) =>
            ht.hasBookmarker($user?.uid ?? ''),
        ),
    );

    /** A gallery's how-tos, under the gallery's own name. */
    type HowToGroup = {
        /** The gallery, when we can name it; undefined for the bookmarks group
         *  and for a gallery we can't resolve. */
        gallery: Gallery | undefined;
        /** Stable key for the `{#each}`, since `gallery` may be undefined. */
        id: string;
        concepts: GalleryHowConcept[];
    };

    /** Which how-tos are in scope: the project's own gallery plus bookmarks when
     *  the filter is on, otherwise everything the creator can reach. */
    let scopedHowTos: GalleryHowTo[] = $derived(
        galleryID && galleryOnly
            ? [...galleryHowTos, ...allBookmarks]
            : HowTos.allAccessiblePublishedHowTos,
    );

    /** The bookmarked how-tos, across every gallery. Their own group, because
     *  grouping by gallery would otherwise scatter them. */
    let bookmarkedConcepts: GalleryHowConcept[] = $derived(
        index
            ? scopedHowTos
                  .filter((ht) => ht.hasBookmarker($user?.uid ?? ''))
                  .map((ht) => index.getGalleryHowConcept(ht.getHowToId()))
                  .filter((c): c is GalleryHowConcept => c !== undefined)
            : [],
    );

    /**
     * The rest, grouped by the gallery that shared them (#1277). The gallery's
     * name comes from the caches the gallery listener already fills — every
     * accessible how-to belongs to a gallery in one of them — so naming a group
     * costs no fetch. The project's own gallery leads; the rest follow by name.
     */
    /**
     * The how-tos a moderator has listed in the guide, as concepts.
     *
     * Their own group rather than one per gallery: a reader who is in none of those
     * galleries has no use for their names, and half of them are not even readable
     * to say what they are called.
     */
    let communityConcepts: GalleryHowConcept[] = $derived(
        index
            ? community
                  .map((ht) => index.getGalleryHowConcept(ht.getHowToId()))
                  .filter((c): c is GalleryHowConcept => c !== undefined)
            : [],
    );

    /** Ids the community group has already shown, so a member of the gallery it
     *  came from doesn't meet the same how-to twice. */
    let communityIDs = $derived(
        new Set(community.map((ht) => ht.getHowToId())),
    );

    let galleryHowGroups: HowToGroup[] = $derived.by(() => {
        if (index === undefined) return [];
        const groups = new Map<string, HowToGroup>();
        for (const howTo of scopedHowTos) {
            if (howTo.hasBookmarker($user?.uid ?? '')) continue;
            if (communityIDs.has(howTo.getHowToId())) continue;
            const concept = index.getGalleryHowConcept(howTo.getHowToId());
            if (concept === undefined) continue;
            // Grouped where the reader can open it, which for a how-to they
            // know only through a repost is not its home (#1065).
            const id = howTo.getGalleryIdFor(
                (id) =>
                    Galleries.accessibleGalleries.has(id) ||
                    Galleries.expandedScopeGalleries.has(id),
            );
            let group = groups.get(id);
            if (group === undefined) {
                group = {
                    gallery:
                        Galleries.accessibleGalleries.get(id) ??
                        Galleries.expandedScopeGalleries.get(id),
                    id,
                    concepts: [],
                };
                groups.set(id, group);
            }
            group.concepts.push(concept);
        }
        return [...groups.values()].toSorted((a, b) => {
            if (galleryID) {
                if (a.id === galleryID && b.id !== galleryID) return -1;
                if (b.id === galleryID && a.id !== galleryID) return 1;
            }
            // An unnameable gallery sorts last rather than under an empty name.
            if (a.gallery === undefined) return b.gallery === undefined ? 0 : 1;
            if (b.gallery === undefined) return -1;
            return a.gallery
                .getName($locales)
                .localeCompare(b.gallery.getName($locales));
        });
    });

    // Keep the search box and the navigation history in sync. The box (`query`) and
    // the top search location are two views of the same thing; these two guarded,
    // convergent effects maintain the invariant "query non-empty ⇔ top of history is a
    // search with that query" without looping:
    //  - typing pushes/refines/pops a search location;
    //  - navigating (push concept, back, home, go-to crumb) updates the history, and
    //    the box follows — cleared on a concept/home, restored on a search.

    // query → history. Reads the store untracked so this depends only on `query`;
    // reconcileSearch returns the same reference when nothing changes, so we skip
    // redundant writes (and avoid a feedback loop with the effect below).
    $effect(() => {
        const q = query;
        const history = get(path);
        const next = reconcileSearch(history, q);
        if (next !== history) path.set(next);
    });

    // history → query. Depends only on the history (query is read untracked); clears
    // the box on a concept/home location and restores it on a search location.
    $effect(() => {
        const top = $path.at(-1);
        const desired = top?.kind === 'search' ? top.query : '';
        if (untrack(() => query) !== desired) query = desired;
    });

    /** Remember the previous history we visited */
    let previousPath: ConceptPath = $state([]);

    /** When the history changes to a different location, scroll to top. */
    $effect(() => {
        if (!sameHistory(previousPath, $path)) {
            scrollToTop();
            previousPath = $path.slice();
        }
    });

    // If the query changes to non-empty, compute matches. getQuery already
    // returns results ordered name-matches-first, then by match quality.
    let results: [Concept, [string, number, number, number]][] | undefined =
        $derived(
            debouncedQuery.current.trim().length >= MIN_QUERY_LENGTH
                ? index?.getQuery(debouncedQuery.current)
                : undefined,
        );

    /**
     * Published kits: the whole listed registry while browsing the kits section, or
     * the ones matching the search while searching (#8).
     *
     * A server query rather than a member of the concept index, which is what every
     * other thing this page browses is. `getListed` is a Firestore query one
     * `KITS_PAGE` long, so a client never holds them all — putting the fetched page into
     * the index would make every kit past it unfindable by search, silently. Loaded through `DB.loadKits()`,
     * never a static import: that dynamic boundary is what keeps `KitDatabase` off the
     * budgeted page graphs (see `importGraph.test.ts`).
     */
    let kits = $state<SerializedKit[] | undefined>(undefined);
    let kitCursor = $state<KitCursor | undefined>(undefined);
    let kitsExhausted = $state(false);
    let kitsLoading = $state(false);
    /** Which kind is being browsed, if any. Never set while searching — see `askKits`. */
    let kind = $state<string | undefined>(undefined);

    /**
     * The kits that ship with Wordplay (#8), which are files in the repo rather than
     * registry documents — so they are held separately and filtered here rather than by
     * `getListed`, whose cursor pagination has nothing to page through for them.
     */
    let builtinKits = $state<SerializedKit[]>([]);
    $effect(() => {
        DB.loadKits().then((db) => (builtinKits = db.getBuiltinKits()));
    });
    /** The built-ins that answer the question on screen, by the same terms and kind. */
    let shownBuiltins = $derived.by(() => {
        const terms = kitTerms();
        return builtinKits.filter(
            (kit) =>
                (kind === undefined || kit.kinds.includes(kind)) &&
                // Searched in full rather than through `words`, which is the server-side
                // prefilter and is deliberately empty for a built-in.
                terms.every((term) =>
                    `${kit.name} ${kit.description} ${kit.exports.join(' ')}`
                        .toLocaleLowerCase()
                        .includes(term),
                ),
        );
    });

    /**
     * The creator's own kits that the registry doesn't list, newest first.
     *
     * The answer to "why isn't mine here", given where the absence is noticed. It costs no
     * query: the owner snapshot listener `loadKitsOnce` starts already keeps these in
     * memory, and `getListed` can never return them — an unapproved kit fails its filter
     * and an unshared one fails it twice.
     *
     * Unfiltered by the kind chooser and the search box on purpose. This is a small,
     * personal list about work in progress, and hiding a creator's own pending kit behind
     * a filter they set for browsing everyone else's would recreate the silence.
     */
    let ownUnlisted = $state<SerializedKit[]>([]);
    $effect(() => {
        if ($user === null || $user === undefined) {
            ownUnlisted = [];
            return;
        }
        DB.loadKits().then(
            (db) =>
                (ownUnlisted = db
                    .getOwnedKits()
                    .filter((kit) => !kit.listed)
                    .toSorted((a, b) => b.updated - a.updated)),
        );
    });

    /**
     * The kinds the filter row offers, counted from the *unfiltered* registry — deriving
     * them from what is on screen would leave the chosen kind as the only option and no
     * way back to any other.
     *
     * A census of what has been fetched rather than of everything published, so a kind
     * that first occurs on a later page isn't offered until you scroll there. Only the
     * menu is partial: choosing a kind queries the server.
     */
    let offeredKinds = $state<{ kind: string; count: number }[]>([]);
    $effect(() => {
        if (kind !== undefined) return;
        const counts = new Map<string, number>();
        for (const kit of [...builtinKits, ...(kits ?? [])])
            for (const k of kit.kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
        offeredKinds = [...counts.entries()]
            .map(([k, count]) => ({ kind: k, count }))
            // Most common first, then alphabetically, so the row doesn't reshuffle as
            // later pages land.
            .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
    });
    /**
     * Bumped whenever the *question* changes, so a page still in flight for the previous
     * one is discarded when it lands. The effect's own `cancelled` flag can't do this:
     * later pages are asked for by the scroll sentinel, not by the effect.
     */
    let kitGeneration = 0;

    /** The terms a search asks the registry for, or none while browsing. */
    function kitTerms(): string[] {
        const query = debouncedQuery.current.trim();
        return searchActive && query.length >= MIN_QUERY_LENGTH
            ? query
                  .toLocaleLowerCase()
                  .split(/\s+/)
                  .filter((term) => term.length > 0)
            : [];
    }

    /** Ask for one page, and keep it only if the question hasn't changed since. */
    async function askKits(generation: number, after: KitCursor | undefined) {
        kitsLoading = true;
        try {
            const db = await DB.loadKits();
            // Narrowed inside the guard so `exactOptionalPropertyTypes` sees a string
            // rather than `string | undefined`: the option is absent or it is a kind.
            const browsing = searchActive ? undefined : kind;
            const page = await db.getListed({
                terms: kitTerms(),
                ...(browsing === undefined ? {} : { kind: browsing }),
                ...(after === undefined ? {} : { after }),
            });
            if (generation !== kitGeneration) return;
            kits =
                after === undefined
                    ? page.kits
                    : appendKits(kits ?? [], page.kits);
            kitCursor = page.cursor;
            kitsExhausted = page.cursor === undefined;
        } catch {
            if (generation === kitGeneration) {
                kits = kits ?? [];
                kitsExhausted = true;
            }
        } finally {
            if (generation === kitGeneration) kitsLoading = false;
        }
    }

    // The first page, re-asked whenever the question changes.
    $effect(() => {
        const searching = searchActive;
        const terms = kitTerms();
        void kind;
        if (!searching && mode !== 'kits') return;
        const generation = ++kitGeneration;
        kitCursor = undefined;
        kitsExhausted = false;
        // Too short to search is not the same as "no kits"; say nothing rather than
        // asking the server for every kit there is.
        if (searching && terms.length === 0) {
            kits = [];
            kitsExhausted = true;
            return;
        }
        kits = undefined;
        void askKits(generation, undefined);
    });

    /** Searchable glossary records (term words and definition prose). Derived
     *  from the locale only — concretizing every definition is too expensive to
     *  redo per query. */
    let glossarySearchables = $derived(buildGlossarySearch($locales));

    /** Glossary terms matching the global search — by word or definition text —
     *  shown alongside concept results. Clicking one opens the glossary and
     *  flashes the entry. */
    let glossaryResults: { id: string; word: string }[] = $derived.by(() => {
        const q = debouncedQuery.current.trim();
        if (q.length < MIN_QUERY_LENGTH) return [];
        return searchItems(glossarySearchables, q, $locales.getLanguages()).map(
            ([id]) => ({
                id,
                word: $locales.getTermByID(id) ?? id,
            }),
        );
    });

    // Find all the highlights in the current documentation so we can render them.
    let highlights = $derived(
        currentConcept === undefined
            ? undefined
            : currentConcept
                  .getDocs($locales)[0]
                  ?.nodes()
                  .filter(
                      (n): n is ConceptLink =>
                          n instanceof ConceptLink &&
                          n.concept.getText().startsWith('@UI/'),
                  )
                  .map((concept) =>
                      concept.concept.getText().substring('@UI/'.length),
                  ),
    );

    /** True while dragging a node the documentation can't remove (a palette concept, or a removal that
     *  would be rejected for breaking the program). Computed once per drag, since the check runs
     *  analysis. Drives the no-drop cursor and gates the drop. */
    let cannotRecycle = $derived(
        $dragged !== undefined && !canRecycleDraggedNode(project, $dragged),
    );

    // When a creator drops on the palette, remove the dragged node from the source it was dragged from.
    function handleDrop() {
        const nodes: Node[] | undefined = $dragged;

        // Release the dragged node.
        if (dragged) dragged.set(undefined);

        // Nothing released, or its removal would be rejected? We're done.
        if (nodes === undefined || !canRecycleDraggedNode(project, nodes))
            return;

        recycleDraggedNode(project, nodes);
    }

    // Navigation: the history → query effect keeps the search box in sync with each of
    // these, so they only need to update the history.

    /** Pop the current location, returning to the previous concept or search results. */
    function back() {
        path.set($path.slice(0, -1));
    }

    /** Return to home: the bottom of the history, which is always a browse section. */
    function home() {
        path.set(popTo($path, 0));
    }

    /** Jump to the location at `index` in the breadcrumb, dropping everything after it. */
    function goTo(index: number) {
        path.set(popTo($path, index));
    }

    /** Whether the location shown is a section's own landing page, the only place its
     *  tab and subsection are *selected*. Before a host gives the history a place,
     *  the live section is what's shown. */
    let onLanding = $derived.by(() => {
        const top = $path.at(-1);
        return top === undefined || top.kind === 'section';
    });

    /** Where the location shown is filed, so the chooser marks the section a concept
     *  belongs to — not whichever was browsed before reaching it. */
    let shown = $derived.by(() => {
        const top = $path.at(-1);
        return top === undefined
            ? { mode, purpose, owner: undefined }
            : locationOf(top, (concept) => index?.getConceptOwner(concept));
    });

    /** Subsections with nothing in them, which get no tab: the project's own concepts
     *  in the standalone guide, which has no project, and borrowed kits' when nothing
     *  is borrowed. */
    let omittedPurposes = $derived(
        [
            ...(standalone ? [Purpose.Project] : []),
            ...((index?.getPrimaryConceptsWithPurpose(Purpose.Kit).length ??
                0) === 0
                ? [Purpose.Kit]
                : []),
        ].map((omitted) => Object.values(Purpose).indexOf(omitted)),
    );

    /** The section the chooser shows: the landing's own, or the one the concept is in. */
    let shownMode = $derived(onLanding ? mode : (shown?.mode ?? mode));

    /** Choose a browse section/subsection. Moving between sections modifies the current
     *  location; from a concept/search it adds a new section location (see
     *  {@link navigateSection}). Also updates the live mode/purpose the browse view and
     *  toggles read (kept in sync with the active section by the effect below). */
    function chooseSection(
        newMode: (typeof Modes)[number],
        newPurpose: PurposeType,
    ) {
        mode = newMode;
        purpose = newPurpose;
        path.set(navigateSection($path, newMode, newPurpose));
    }

    // history → section filters. When the top of the history is a section (we navigated
    // back/over to a browse page), restore the section + subsection it captured into the
    // live mode/purpose. Reads mode/purpose untracked so this depends only on the history.
    $effect(() => {
        const top = $path.at(-1);
        if (top?.kind === 'section') {
            if (untrack(() => mode) !== top.mode) mode = top.mode;
            if (untrack(() => purpose) !== top.purpose) purpose = top.purpose;
        }
    });
</script>

<!-- Drop what's being dragged if the window loses focus. -->
<svelte:window onblur={() => dragged?.set(undefined)} />

{#snippet sentinel()}
    <!-- Infinite-scroll sentinel: reveals another page of concept results, or asks the
         registry for another page of kits, as it approaches the viewport. -->
    <div bind:this={resultsSentinel} aria-hidden="true"></div>
{/snippet}

<div class="header">
    <span data-uiid="docsSearch" class="search-wrap">
        <TextField
            id="concept-search"
            placeholder={SEARCH_SYMBOL}
            description={(l) => l.ui.docs.field.search}
            bind:text={query}
            fill
        />
    </span>
    {#if !searchActive}
        <!-- The section tabs draw the rule under the sticky header, so everything
             below them — the subsection filter, the breadcrumbs, and the scrolling
             content — reads as the selected section's panel. -->
        <Tabbed
            id="docs-browse"
            uiid="docsModeToggle"
            tabs={(l) => l.ui.docs.mode.browse}
            icons={ModeIcons}
            choice={onLanding ? Modes.indexOf(mode) : undefined}
            within={onLanding ? undefined : Modes.indexOf(shownMode)}
            select={(choice) => {
                const chosen = Modes[choice];
                if (chosen !== undefined)
                    chooseSection(chosen, shown?.purpose ?? purpose);
            }}
        />
        <!-- The code section's subsections are a second row of tabs: choosing one
             swaps the page below, as choosing a section does. No `id`, so it claims
             no panel of its own — the section tabs above label the panel. -->
        {#if shownMode === 'language'}
            <Tabbed
                tabs={(l) => l.ui.docs.mode.purpose}
                icons={getPurposeIcons($locales.getLocale().language)}
                choice={onLanding
                    ? Object.values(Purpose).indexOf(purpose)
                    : undefined}
                within={onLanding || shown?.purpose === undefined
                    ? undefined
                    : Object.values(Purpose).indexOf(shown.purpose)}
                select={(choice) => {
                    const chosen = Object.values(Purpose)[choice];
                    if (chosen !== undefined) chooseSection('language', chosen);
                }}
                wrap
                omit={omittedPurposes}
            />
        {/if}
    {/if}

    {#if !standalone && $path.length > 1}
        <nav
            class="path"
            aria-label={$locales.getPrimaryPlainText(
                (l) => l.ui.docs.breadcrumb.label,
            )}
        >
            <Button tip={(l) => l.ui.docs.button.back} icon="←" action={back}
            ></Button>
            {#each $path as place, index}
                {@const isLast = index === $path.length - 1}
                {#if index > 0}<span class="sep" aria-hidden="true">/</span
                    >{/if}{#if index === 0}<button
                        type="button"
                        class="linklike crumb home"
                        title={$locales.getPlainText(
                            (l) => l.ui.docs.button.home,
                        )}
                        aria-label={$locales.getPrimaryPlainText(
                            (l) => l.ui.docs.breadcrumb.home,
                        )}
                        onclick={home}>{withMonoEmoji(HOME_SYMBOL)}</button
                    >{:else}{@const label = placeLabel(
                        place,
                        $locales,
                    )}{#if isLast}<span
                            class="linklike inactive crumb"
                            aria-current="page">{label}</span
                        >{:else}<button
                            type="button"
                            class="linklike crumb"
                            onclick={() => goTo(index)}>{label}</button
                        >{/if}{/if}
            {/each}
        </nav>
    {/if}
</div>
<section
    class="documentation"
    class:rejected={cannotRecycle}
    data-testid="documentation"
    data-uiid="documentation"
    aria-label={$locales.getPrimaryPlainText((l) => l.ui.docs.label)}
    onpointerup={handleDrop}
    bind:this={view}
    bind:clientWidth={viewWidth}
    bind:clientHeight={viewHeight}
>
    <!-- The panel the section tabs control. It can't be a child of Tabbed: it's a
         scrolling sibling of the sticky header, so it's wired up by id instead. -->
    <!-- Reading a concept's documentation is long-form prose, so it carries the
         writing mode; browsing a listing is not, and must not — a card grid
         inside vertical text is laid out within a column and collapses to a
         column's width (38px against 1248) whatever mode it declares for
         itself. This pane shows one or the other, never both, so the condition
         is the whole rule, and it reaches every concept view: a structure's
         binds included. -->
    <div
        class="content"
        class:reading-surface={currentConcept !== undefined && !searchActive}
        class:reading-pane={currentConcept !== undefined && !searchActive}
        id="docs-browse-panel"
        role="tabpanel"
        aria-labelledby="docs-browse-tab-{Modes.indexOf(shownMode)}"
    >
        <!-- Search mode is prioritized over a selected concept or the home page -->
        {#if searchActive}
            {#if results}
                <!-- Glossary matches first (usually one or two), shown as
                     glossary entries; clicking the word jumps to the entry. -->
                {#each glossaryResults as term (term.id)}
                    <GlossaryEntry id={term.id} />
                {/each}
                <!-- Kits come from the server rather than the concept index, so they
                     are their own group rather than mixed into the ranked results —
                     there is no shared score to interleave them by. -->
                {#if kits && kits.length > 0}
                    <Subheader text={(l) => l.ui.docs.kits.header} />
                    <div class="kits">
                        {#each kits as kit (kit.id)}
                            <KitPreview {kit} />
                        {/each}
                    </div>
                {/if}
                {#each results.slice(0, resultLimit) as [concept, text]}
                    {@const match = text[0]}
                    {@const start = text[1]}
                    {@const end = text[2]}
                    <div class="result">
                        <ConceptPreview
                            {concept}
                            elide
                            node={concept.getRepresentation($locales, true)}
                        />
                        <!-- Show the matching text, highlighting the matched range. -->
                        <div class="matches">
                            <Note
                                >{match.substring(0, start)}<mark class="match"
                                    >{match.substring(start, end)}</mark
                                >{match.substring(end)}</Note
                            >
                        </div>
                    </div>
                {/each}
                {#if results.length === 0 && glossaryResults.length === 0 && (kits?.length ?? 0) === 0}
                    <Notice text={(l) => l.ui.docs.note.noMatches} />
                {/if}
                {@render sentinel()}
            {:else}
                <!-- Query too short to search yet: prompt to keep typing. -->
                <Note
                    ><LocalizedText
                        path={(l) => l.ui.docs.note.keepTyping}
                    /></Note
                >
            {/if}
        {:else}
            <!-- A selected concept is prioritized over the home page -->
            {#if currentConcept}
                {#if currentConcept instanceof StructureConcept}
                    <StructureConceptView concept={currentConcept} />
                {:else if currentConcept instanceof FunctionConcept}
                    <FunctionConceptView concept={currentConcept} />
                    <!-- If it's a bind, don't show a bind view, show the concept that owns the bind, and ask it to scroll to it -->
                {:else if currentConcept instanceof BindConcept}
                    {@const owner = index?.getConceptOwner(currentConcept)}
                    {#if owner instanceof FunctionConcept}
                        <FunctionConceptView
                            concept={owner}
                            subconcept={currentConcept}
                        />
                    {:else if owner instanceof StructureConcept}
                        <StructureConceptView
                            concept={owner}
                            subconcept={currentConcept}
                        />
                    {:else if owner instanceof StreamConcept}
                        <StreamConceptView
                            concept={owner}
                            subconcept={currentConcept}
                        />
                    {/if}
                {:else if currentConcept instanceof ConversionConcept}
                    <ConceptView concept={currentConcept} />
                {:else if currentConcept instanceof StreamConcept}
                    <StreamConceptView concept={currentConcept} />
                {:else if currentConcept instanceof NodeConcept}
                    <NodeConceptView concept={currentConcept} />
                {:else if currentConcept instanceof HowConcept}
                    <HowConceptView concept={currentConcept} />
                {:else if currentConcept instanceof GalleryHowConcept}
                    <HowToConceptView concept={currentConcept} />
                {:else}
                    <ConceptPreview
                        node={currentConcept.getRepresentation($locales, true)}
                        concept={currentConcept}
                    />
                {/if}
                <!-- Glossary mode renders its own list (no concept index needed). -->
            {:else if mode === 'glossary'}
                <GlossaryView />
                <!-- Home page is default. -->
            {:else if index}
                {#if mode === 'howto'}
                    {#if howTos === undefined}
                        <Spinning></Spinning>
                    {:else}
                        <HeaderAndExplanation
                            text={(l) => l.ui.docs.how.explain}
                            sub
                        />
                        {#if !standalone && gallery}
                            <Mode
                                modes={(l) => l.ui.docs.mode.howToFilter}
                                choice={galleryOnly ? 1 : 0}
                                select={(choice) => {
                                    galleryOnly = choice === 1;
                                }}
                            />
                        {/if}
                        <!-- Gallery how-tos live here rather than on the
                             galleries page (#1277), grouped by the gallery that
                             shared them so each group can link to that gallery's
                             how-to space — the only way in for a gallery whose
                             projects you can't see. The groups sit alongside the
                             built-in categories below, since a gallery is the
                             category here. -->
                        <!-- Three levels, because there are three: the section,
                             where a how-to came from, and what it is about. They
                             were one, so a gallery's name and "How-tos" itself
                             read as peers. `Nested` deepens the outline for the
                             names inside a source, so the document outline says
                             the same thing the sizes do. -->
                        <Nested>
                            {#if bookmarkedConcepts.length > 0}
                                <Subheader
                                    text={(l) => l.ui.docs.how.bookmarked}
                                />
                                <div class="howtos">
                                    {#each bookmarkedConcepts as how (how.getHowToId())}
                                        <ConceptPreview
                                            concept={how}
                                            node={how.getRepresentation()}
                                            elide
                                        />
                                    {/each}
                                </div>
                            {/if}
                            {#if communityConcepts.length > 0}
                                <Subheader
                                    text={(l) => l.ui.docs.how.community}
                                />
                                <div class="howtos">
                                    {#each communityConcepts as how (how.getHowToId())}
                                        <ConceptPreview
                                            concept={how}
                                            node={how.getRepresentation()}
                                            elide
                                        />
                                    {/each}
                                </div>
                            {/if}
                            {#if galleryHowGroups.length > 0}
                                <Subheader
                                    text={(l) => l.ui.docs.how.galleries}
                                />
                                <Nested>
                                    {#each galleryHowGroups as group (group.id)}
                                        <Subheader>
                                            {#if group.gallery}
                                                <Link
                                                    to={`/gallery/${group.id}/howto`}
                                                    >{group.gallery.getName(
                                                        $locales,
                                                    )}</Link
                                                >
                                            {:else}
                                                <LocalizedText
                                                    path={(l) =>
                                                        l.ui.docs.how.category
                                                            .gallery}
                                                />
                                            {/if}
                                        </Subheader>
                                        <div class="howtos">
                                            {#each group.concepts as how (how.getHowToId())}
                                                <ConceptPreview
                                                    concept={how}
                                                    node={how.getRepresentation()}
                                                    elide
                                                />
                                            {/each}
                                        </div>
                                    {/each}
                                </Nested>
                            {/if}

                            {@const builtInHowTo = index.concepts.filter(
                                (c) => c instanceof HowConcept,
                            )}
                            {#if builtInHowTo.length > 0}
                                <Subheader
                                    text={(l) => l.ui.docs.how.wordplay}
                                />
                                <Nested>
                                    {#each keysOf(HowToCategories) as category}
                                        {@const categoryHowTos =
                                            builtInHowTo.filter(
                                                (howTo) =>
                                                    howTo.how.category ===
                                                    category,
                                            )}
                                        {#if categoryHowTos.length > 0}
                                            <Subheader
                                                text={(l) =>
                                                    l.ui.docs.how.category[
                                                        category
                                                    ]}
                                            />
                                            <div class="howtos">
                                                {#each categoryHowTos as how (how.how.id)}
                                                    <ConceptPreview
                                                        concept={how}
                                                        node={how.getRepresentation()}
                                                        elide
                                                    />
                                                {/each}
                                            </div>
                                        {/if}
                                    {/each}
                                </Nested>
                            {/if}
                        </Nested>
                    {/if}
                {:else if mode === 'kits'}
                    <!-- The published-kit registry, which used to be a route of its
                         own (#8). It belongs here: this is where a creator looks for
                         things to put in a program, and a kit is one of them. -->
                    <Subheader text={(l) => l.ui.docs.kits.header} />
                    <MarkupHTMLView markup={(l) => l.ui.docs.kits.prompt} />
                    <!-- What the kits in hand share, most common first. Only what has
                         been loaded, so a kind that first appears on a later page isn't
                         offered until you reach it — but choosing one asks the server,
                         so the results themselves are never partial. -->
                    {#if offeredKinds.length > 0}
                        <KitKindFilter
                            kinds={offeredKinds}
                            chosen={kind}
                            choose={(chosen: string | undefined) =>
                                (kind = chosen)}
                        />
                    {/if}
                    <!-- The creator's own kits that aren't listed, above everything and
                         only for them. A creator who published one and can't find it here
                         is looking at an absence, and this is where the absence is; the
                         share dialog says the same thing, but nothing sends them back to
                         it weeks later. -->
                    {#if ownUnlisted.length > 0}
                        <Subheader text={(l) => l.ui.docs.kits.yours} />
                        <div class="kits">
                            {#each ownUnlisted as kit (kit.id)}
                                <KitPreview {kit} standing />
                            {/each}
                        </div>
                    {/if}
                    <!-- One list. The kits that ship with Wordplay lead it, because they
                         are always there and cost no query, but they are not marked as
                         such: whether a kit came with the app or from a creator is a fact
                         about us, not about what it does for whoever is reading. -->
                    {#if shownBuiltins.length > 0 || (kits !== undefined && kits.length > 0)}
                        <div class="kits">
                            {#each [...shownBuiltins, ...(kits ?? [])] as kit (kit.id)}
                                <KitPreview {kit} />
                            {/each}
                        </div>
                    {/if}
                    {#if kits === undefined}
                        <Spinning />
                    {:else if kits.length === 0 && shownBuiltins.length === 0}
                        <Notice
                            text={(l) =>
                                kind === undefined
                                    ? l.ui.docs.kits.empty
                                    : l.ui.docs.kits.none}
                        />
                    {:else}
                        {@render sentinel()}
                    {/if}
                {:else if purpose === Purpose.Project}
                    {@const projectConcepts =
                        index.getPrimaryConceptsWithPurpose(Purpose.Project)}
                    {#if projectConcepts.length > 0}
                        <ConceptsView
                            category={(l) => l.glossary.project.word}
                            concepts={projectConcepts}
                            {collapse}
                            {row}
                            describe={false}
                        />
                    {:else}
                        <Subheader
                            text={(l) => l.ui.docs.purposes.Project.header}
                        />
                        <em
                            ><LocalizedText
                                path={(l) => l.ui.docs.note.empty}
                            /></em
                        >
                    {/if}
                {:else}
                    <!-- All other purposes render as labeled groups (shared with
                         the Wellspring sidebar via getConceptGroups). -->
                    {#each getConceptGroups(purpose, index, project) as group}
                        <HeaderAndExplanation text={group.header} sub />
                        <ConceptGroupView
                            concepts={group.concepts}
                            {collapse}
                            {row}
                        />
                    {/each}
                {/if}
            {:else}
                No index.
            {/if}
        {/if}
    </div>
    {#key highlights}
        {#each highlights ?? [] as highlight}
            <TutorialHighlight id={highlight} />
        {/each}
    {/key}
</section>

<style>
    .documentation {
        flex: 1;
        background-color: var(--wordplay-background);
        display: flex;
        flex-direction: column;
        height: 100%;
        transition:
            width ease-out,
            visibility ease-out,
            opacity ease-out;
        transition-duration: calc(var(--animation-factor) * 200ms);
    }

    /* Dragging a node the documentation can't remove: show that dropping here won't do anything. */
    .documentation.rejected {
        cursor: no-drop;
    }

    .content {
        flex: 1;
        padding: var(--wordplay-spacing-double);
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing-triple);
    }

    .content:focus {
        outline: none;
    }

    .header {
        background-color: var(--wordplay-background);
        /* No bottom border: the section tabs draw the rule that separates this
           sticky header from the content it controls. */
        padding: var(--wordplay-spacing);
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing);
        position: sticky;
        /* In the standalone guide, .guide sets --guide-sticky-top to the pinned
           breadcrumb bar's height so this header pins directly below it.
           Everywhere else the variable is unset and this resolves to 0. */
        top: var(--guide-sticky-top, 0);
        z-index: 1;
        margin-inline-start: var(--wordplay-spacing-half);
        margin-inline-end: var(--wordplay-spacing-half);
    }

    /* The search field's parent needs to be block so the field fills width. */
    .search-wrap {
        display: block;
    }

    .path {
        display: flex;
        flex-direction: row;
        flex-wrap: nowrap;
        /* The trail runs along the text, so that is the axis it scrolls. */
        overflow-inline: auto;
        font-size: var(--wordplay-small-font-size);
        gap: var(--wordplay-spacing-half);
        padding-inline-start: var(--wordplay-spacing);
        align-items: center;
    }

    /* Only what the scrolling trail needs beyond `.linklike`: crumbs must not
       shrink or wrap, since the row scrolls rather than reflowing. */
    .crumb {
        flex-shrink: 0;
        margin: 0;
        white-space: nowrap;
        text-decoration: none;
    }

    .sep {
        flex-shrink: 0;
        color: var(--wordplay-relation-color);
    }

    .result {
        margin-top: var(--wordplay-spacing);
    }

    /* Cap how-to output previews in search results so they don't fill the full result row. */
    .result :global(.view.how) {
        max-width: 10em;
    }

    .matches {
        margin-inline-start: var(--wordplay-spacing);
    }
    /* A real highlight, not a color-only text change (like ProjectPreview's
       search highlight). Always-black text: gold passes 4.5:1 under black in
       both modes (see .highlight-surface in app.html). */
    .match {
        background-color: var(--wordplay-highlight-color);
        color: var(--black-light);
        padding: 0 var(--wordplay-spacing-quarter);
        border-radius: var(--wordplay-editor-radius);
    }

    /* One column per tile, like `.howtos` — a kit tile is a name, a description and
       a preview glyph, which reads as a row rather than a card. */
    .kits {
        display: flex;
        flex-direction: column;
        gap: var(--wordplay-spacing);
        margin-block-end: var(--wordplay-spacing);
    }

    .howtos {
        /* A card grid, not a flow of prose. It needs no writing mode of its own
           because the browse panel is deliberately not a reading surface: a
           block inside vertical text is laid out within a *column*, so a grid
           placed there collapses to a column's width however it declares
           itself — measured at 38px against 1248px horizontally. Only the prose
           in this pane is marked, never the directory around it. */
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(10em, 1fr));
        gap: var(--wordplay-spacing-double);
        align-items: start;
    }
</style>
