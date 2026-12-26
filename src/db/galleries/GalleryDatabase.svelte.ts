import { isPermanentSaveError } from '#db/firebaseErrorDetail.ts';
import type { ProjectID } from '#db/projects/ProjectSchemas.ts';
import {
    and,
    arrayRemove,
    arrayUnion,
    collection,
    deleteDoc,
    doc,
    getDoc,
    getDocs,
    limit,
    onSnapshot,
    query,
    setDoc,
    where,
    writeBatch,
    type QueryFieldFilterConstraint,
    type Unsubscribe,
} from 'firebase/firestore';
import { SvelteMap } from 'svelte/reactivity';
import { v4 as uuidv4 } from 'uuid';
import { getExampleGalleries } from '../../examples/examples';
import { localeToString } from '#locale/Locale.ts';
import type Locales from '#locale/Locales.ts';
import {
    type Database,
    type SaveCounts,
    type SaveError,
} from '#db/Database.ts';
import exceedsDocLimit from '#db/exceedsDocLimit.ts';
import { firestore } from '#db/firebase.ts';
import { unknownFlags } from '#db/projects/Moderation.ts';
import { ProjectCardsCollection } from '#db/projects/projectCard.ts';
import { MAX_BATCH_LOOKUPS } from '#db/firestoreLimits.ts';
import { Domain } from '#db/Domains.ts';
import isQuotaError from '#db/isQuotaError.ts';
import SaveTracker, { type RePush } from '#db/SaveTracker.svelte.ts';
import { GalleryServerOwnedFields } from '#db/rulesFields.ts';
import supportsIndexedDB from '#db/supportsIndexedDB.ts';
import Watchers from '#db/Watchers.ts';
import type Project from '#db/projects/Project.ts';
import type { Character } from '#db/characters/Character.ts';

import {
    ClassesCollection,
    ClassSchema,
    getClass,
    updateClass,
} from '#db/teachers/TeacherDatabase.svelte.ts';
import Gallery, {
    deserializeGallery,
    parseGallery,
    GallerySchemaLatestVersion,
    type SerializedGallery,
} from '#db/galleries/Gallery.ts';

/** The name of the galleries collection in Firebase */
export const GalleriesCollection = Domain.Galleries;

/** Why a gallery isn't available: 'missing' means the lookup succeeded and
 *  there's nothing here for this viewer; 'unreachable' means we never got an
 *  answer. Only the second is worth asking someone to check their connection. */
export type GalleryFailure = 'missing' | 'unreachable';

/** What a public watch is doing: reading, refused, or unable to reach the cloud. */
export type PublicWatchState = 'watching' | 'denied' | 'unreachable';

/** The outcome of looking a gallery up. See {@link GalleryDatabase.find}. */
export type GalleryResult =
    { kind: 'found'; gallery: Gallery } | { kind: GalleryFailure };

/** The in-memory representation of a Gallery, for type safe manipulation and analysis. */
/** The lists that index what belongs to a gallery. Each member's own document
 *  is what says it belongs, and every deliberate change to these lists is an
 *  arrayUnion/arrayRemove, so an update only ever adds what it knows of. */
const GalleryIndexFields = ['projects', 'characters', 'howTos'] as const;

/** A gallery as a merge update: without the server's fields, and with each index
 *  list as a union rather than a replacement. Sent whole, a list is only as fresh
 *  as this client's copy, and a copy that had stopped receiving snapshots wrote a
 *  class gallery's 29 projects back as 14. */
/** The lists of who is in a gallery. */
const GalleryMemberFields = ['curators', 'creators'] as const;

export function toMergeUpdate(
    gallery: Gallery,
    /** The gallery as it stood before this edit, when that is known. */
    previous?: Gallery,
): Record<string, unknown> {
    const data: Record<string, unknown> = { ...gallery.data };
    for (const field of GalleryServerOwnedFields) delete data[field];
    // Who is in a gallery is sent only as the change this edit made to it.
    // Sent whole, the lists were this client's copy of them, so renaming a
    // gallery a moment after a student joined took the student back out.
    if (previous !== undefined)
        for (const field of GalleryMemberFields) {
            const before = previous.data[field];
            const after = gallery.data[field];
            const added = after.filter((uid) => !before.includes(uid));
            const removed = before.filter((uid) => !after.includes(uid));
            if (added.length === 0 && removed.length === 0) delete data[field];
            else if (removed.length === 0) data[field] = arrayUnion(...added);
            else if (added.length === 0) data[field] = arrayRemove(...removed);
            // Both at once cannot be said as one change, so the list goes whole.
        }
    for (const field of GalleryIndexFields) {
        const ids = gallery.data[field];
        if (ids.length > 0) data[field] = arrayUnion(...ids);
        else delete data[field];
    }
    return data;
}

export default class GalleryDatabase {
    /** The main database that manages this gallery database */
    readonly database: Database;

    /** Each gallery with unsaved edits, as it stood before the first of them. */
    private readonly unsavedFrom = new Map<string, Gallery>();

    /**
     * A reactive map of the galleries that have been loaded from the database because this creator is a creator or curator of the gallery.
     **/
    readonly accessibleGalleries: SvelteMap<string, Gallery> = new SvelteMap();

    /**
     * A reactive map of the galleries where the user has access to its how-tos via "expanded scope"
     * (i.e., they are a creator or curator of a gallery A, which gives them access to gallery B
     * iff the curator of gallery A is the curator of gallery B and set the visibility of how-tos
     * to "expanded" for gallery B.)
     */
    readonly expandedScopeGalleries: SvelteMap<string, Gallery> =
        new SvelteMap();

    /** A reactive loading status, for the UI. */
    private status = $state<'loading' | 'noaccess' | 'loggedout' | 'loaded'>(
        'loading',
    );

    /** Example hard coded galleries */
    private exampleGalleries: Gallery[] = $state([]);

    /** Public galleries that have been loaded individually, by gallery ID. */
    readonly publicGalleries: SvelteMap<string, Gallery> = new SvelteMap();

    /** Whether this is a browser with IndexedDB support. */
    readonly IndexedDBSupported = supportsIndexedDB();

    /** Flips true once the accessible/expanded-scope maps have been populated
     *  from the local cache (or immediately, when there's no IndexedDB). */
    hydrated: boolean = $state(false);

    /** The galleries last read from the local cache. Held separately from the
     *  role-split maps because the accessible/expanded-scope assignment depends
     *  on the current user, which may not be known yet when the cache first
     *  emits — `applySplit` re-derives the maps from this whenever either the
     *  cache or the user changes. */
    private cachedGalleries: Gallery[] = [];

    /** Per-item cloud-save tracking (unsaved set, errors, counts, durable dirty
     *  rows), shared with the other domain facades. See {@link SaveTracker}. */
    private readonly saves = new SaveTracker({
        domain: Domain.Galleries,
        rePush: (id) => this.rePush(id),
        localDB: () => this.database.localDB,
        track: (write) => this.database.track(write),
        deviceCount: () => this.accessibleGalleries.size,
        supported: () => this.IndexedDBSupported,
        isHydrated: () => this.hydrated,
        onStorageFull: () =>
            this.database.reportBanner((l) => l.ui.banner.storageFull),
    });

    /** The cloud write in flight for each gallery, so two edits of one gallery
     *  are applied in order rather than racing.
     *
     *  Every write here is a whole-document `setDoc`, so concurrent writes are
     *  last-one-to-arrive-wins over the entire gallery — and creating a gallery
     *  is itself an edit. A curator who renamed a gallery in the moments after
     *  creating it therefore lost the name: the rename was built from correct
     *  data and written correctly, and then the create's own `setDoc`, still in
     *  flight, landed on top of it and restored "Untitled". Nothing reported a
     *  failure, because neither write failed. */
    private readonly writing = new Map<string, Promise<unknown>>();

    /** IDs of the user's galleries whose latest edit hasn't been confirmed
     *  saved in the cloud (write pending or failed). */
    get unsavedIDs() {
        return this.saves.unsavedIDs;
    }

    /** Whether this device's copy should still win over the cloud's; see
     *  {@link SaveTracker.isLocallyAuthoritative}. */
    isLocallyAuthoritative(id: string): boolean {
        return this.saves.isLocallyAuthoritative(id);
    }

    /** Save failures for the save-status dialog. */
    get saveErrors(): SaveError[] {
        return this.saves.saveErrors;
    }

    /** How many of the user's galleries (those they curate or create) are saved
     *  on this device, in the cloud, and unsaved. */
    get saveCounts(): SaveCounts {
        return this.saves.saveCounts;
    }

    /** The unsubscribe function for the real time query for galleries this user has access to. */
    /** The user's galleries listeners — one per `array-contains` clause; see
     *  `startSync`. */
    private galleriesQueryUnsubscribes: Unsubscribe[] = [];

    /** The gallery IDs each of those listeners currently matches, so a document
     *  leaving one is only evicted when no other listener still has it. A user
     *  who is both a curator and a creator of a gallery appears in two of them,
     *  and being dropped as a creator must not remove a gallery they still
     *  curate. `CharactersDatabase` decides removal against the same union, for
     *  the same reason. */
    private readonly galleryQueryIDs = new Map<string, Set<string>>();

    /** A sorted, comma-joined key of the accessible-gallery IDs the projects
     *  query was last subscribed for. We only re-subscribe the projects query
     *  when this set actually changes — re-subscribing on every galleries
     *  snapshot needlessly tore down and rebuilt all project listeners. */
    private watchedGalleryKey: string | undefined = undefined;

    /** Ref-counted public watches, keyed by gallery ID. Four surfaces can show
     *  one gallery's how-tos at once, so they share one subscription. */
    private readonly publicWatchers = new Watchers();

    /** Whether each live public watch subscribed the gallery document, so a role
     *  change that makes the answer different restarts just that watch rather
     *  than every one of them on every galleries snapshot. */
    private readonly publicGalleryListening = new Map<string, boolean>();

    /** What each public watch is doing. Exists so that "we were refused" is
     *  distinguishable from "there is nothing here" — a denied read otherwise
     *  renders as a legitimately empty space. */
    readonly publicWatchState: SvelteMap<string, PublicWatchState> =
        new SvelteMap();

    /** A list of projects on which listeners for gallery updates to keep data in sync. */
    private listeners: Map<ProjectID, Set<(gallery: Gallery) => void>> =
        new Map();

    constructor(database: Database) {
        this.database = database;

        // Add the example galleries to the database.
        const examples = getExampleGalleries(database.Locales.getLocaleSet());
        for (const gallery of examples) {
            this.publicGalleries.set(gallery.getID(), gallery);
            this.exampleGalleries.push(gallery);
        }

        // When the list of locales change, recreate the galleries with the new locales.
        database.Locales.locales.subscribe((locales) => {
            // Update each gallery store with the new localized gallery.
            const localizedExamples = getExampleGalleries(locales);
            for (const gallery of localizedExamples) {
                this.publicGalleries.set(gallery.getID(), gallery);
            }
            // Update the list of example galleries.
            this.exampleGalleries = localizedExamples;
        });

        // Warm the accessible/expanded-scope maps from the local cache before
        // (and independently of) the cloud listener.
        this.hydrate();

        this.registerRealtimeUpdates();
    }

    getExampleGalleries() {
        return this.exampleGalleries;
    }

    /** Populate the role-split maps from the shared local cache, then keep them
     *  in sync with local writes (including cross-tab). The first emission flips
     *  `hydrated`. */
    async hydrate() {
        if (!this.IndexedDBSupported) {
            this.hydrated = true;
            return;
        }
        // Seed the in-memory unsaved set from the durable dirty table BEFORE the
        // cloud listener runs, so its skip-dirty guard preserves local edits
        // that haven't reached the cloud yet.
        await this.saves.seedDirty();
        let firstEmission = true;
        this.database.localDB.getAllGalleries().subscribe((galleries) => {
            // Defend against a malformed or unknown-version cached doc: drop it
            // rather than letting one bad gallery throw and abort hydration.
            this.cachedGalleries = galleries
                .map((g) => {
                    try {
                        return deserializeGallery(g);
                    } catch (error) {
                        console.error(error);
                        return undefined;
                    }
                })
                .filter((g): g is Gallery => g !== undefined);
            this.applySplit();
            if (firstEmission) {
                firstEmission = false;
                this.hydrated = true;
            }
        });
    }

    /** Re-derive the accessible/expanded-scope maps from the cached galleries
     *  using the current user. Additive and corrective (moves a gallery between
     *  maps if the user's role changed) but never blanket-clears, so it coexists
     *  with the cloud listener's incremental updates. No-op until the user is
     *  known. Never writes to the cache, so the hydrate subscription can't loop. */
    private applySplit() {
        const uid = this.database.getUser()?.uid;
        if (uid === undefined) return;
        for (const gallery of this.cachedGalleries) {
            const id = gallery.getID();
            if (
                gallery.getCreators().includes(uid) ||
                gallery.getCurators().includes(uid)
            ) {
                this.accessibleGalleries.set(id, gallery);
                this.expandedScopeGalleries.delete(id);
            } else {
                this.expandedScopeGalleries.set(id, gallery);
                this.accessibleGalleries.delete(id);
            }
        }
        // The cold-start path fills these maps too, and the how-to listeners are
        // built from both of them. Gated inside, so a hydration that changes no
        // membership re-subscribes nothing.
        this.database.HowTos.galleriesChanged();
        // A gallery that just moved into a role map is now covered by those
        // listeners, so whatever public watch stood in for them can stand down.
        this.reevaluatePublicWatches();
        this.database.HowTos.reevaluateWatches();
    }

    /** Mirror authoritative galleries into the local cache for cold-start
     *  hydration. Never called from the hydrate path, to avoid a write/emit
     *  loop. */
    private async cacheGalleriesLocally(galleries: Gallery[]) {
        if (!this.IndexedDBSupported || galleries.length === 0) return;
        try {
            // Await so a rejected write (e.g. full storage) is caught; this
            // mirrors cloud data, so surface a transient banner, not data loss.
            await this.database.localDB.saveGalleries(
                galleries.map((g) => g.getData()),
            );
        } catch (error) {
            if (isQuotaError(error))
                this.database.reportBanner(
                    (l) => l.ui.banner.storageFull,
                    error,
                );
            else console.error(error);
        }
    }

    /** Clear the local gallery cache and the cloud-sourced maps. Used on
     *  account-switch and explicit sign-out, mirroring Projects' local wipe.
     *  Leaves example/public galleries (not user-scoped) untouched. */
    async clearLocal() {
        this.cachedGalleries = [];
        this.accessibleGalleries.clear();
        this.expandedScopeGalleries.clear();
        await this.saves.clearTracking();
        if (this.IndexedDBSupported)
            await this.database.localDB.deleteAllGalleries();
    }

    /** Find all galleries that this user has access to */
    registerRealtimeUpdates() {
        // No database access? Bail and mark an error.
        if (firestore === undefined) {
            this.status = 'noaccess';
            return;
        }

        // No user? Bail and mark an error.
        const user = this.database.getUser();
        if (user === null) {
            this.status = 'loggedout';
            // Signing out does not stop a visitor reading a public space, so the
            // public watches stay — but which of them need a subscription of
            // their own has just changed.
            this.reevaluatePublicWatches();
            return;
        }

        this.status = 'loading';
        this.database.markSyncing(Domain.Galleries);

        // The user is now known, so derive the maps from whatever the local
        // cache already holds — galleries appear immediately (and offline),
        // before the cloud snapshot arrives.
        this.applySplit();

        // Reset so the first snapshot for this (re)subscription always syncs the
        // projects query for the new user/access.
        this.watchedGalleryKey = undefined;

        // Three listeners rather than one `or(...)`, because Firestore permits
        // exactly one `array-contains` per query — including inside a
        // disjunction. These three clauses were a single `or()` carrying three
        // of them, so the query was rejected outright with "Only a single
        // array-contains clause is allowed in a query" and this listener never
        // delivered a snapshot at all. Nothing surfaced: galleries still
        // appeared, because they come from the local cache and from explicit
        // `find()` reads, so what was actually lost was every *live* update —
        // a gallery just created not reaching the share picker, a how-to space
        // rendering empty, membership changes never arriving. It read as flaky
        // sync, and it is the standing flake in the e2e suite's gallery specs.
        // Each wrapped in `and()` even where it is one clause, so all three are
        // the same composite-constraint type and `query()` takes them uniformly.
        const clauses = [
            ['curators', and(where('curators', 'array-contains', user.uid))],
            ['creators', and(where('creators', 'array-contains', user.uid))],
            [
                'howToViewers',
                and(
                    where('howToExpandedVisibility', '==', true),
                    where('howToViewersFlat', 'array-contains', user.uid),
                ),
            ],
        ] as const;

        // Captured because the guard above doesn't narrow inside the callback.
        const db = firestore;
        this.galleriesQueryUnsubscribes = clauses.map(([key, clause]) =>
            this.database.listen((ended) =>
                onSnapshot(
                    query(collection(db, GalleriesCollection), clause),
                    async (snapshot) => {
                        this.galleryQueryIDs.set(
                            key,
                            new Set(snapshot.docs.map((each) => each.id)),
                        );
                        // Go through all of the galleries and update them.
                        const synced: Gallery[] = [];
                        snapshot.forEach((galleryDoc) => {
                            // Wrap it in a gallery. Defend against a malformed or
                            // unknown-version doc: skip it rather than letting one bad
                            // gallery throw and abort the whole snapshot.
                            let gallery: Gallery;
                            try {
                                gallery = deserializeGallery(galleryDoc.data());
                            } catch (error) {
                                console.error(error);
                                return;
                            }

                            // Skip galleries with unsaved local edits not yet pushed:
                            // our local copy is authoritative until flushUnsaved replays
                            // it, so don't let an older cloud version overwrite it in
                            // memory or the cache. Not once the write has been refused
                            // permanently, though — there is then nothing to replay, and
                            // holding authority would blind the gallery to every later
                            // snapshot.
                            if (this.isLocallyAuthoritative(gallery.getID()))
                                return;

                            synced.push(gallery);

                            if (
                                gallery.getCreators().includes(user.uid) ||
                                gallery.getCurators().includes(user.uid)
                            ) {
                                // Get the store for the gallery, or make one if we don't have one yet, and update the map.
                                // Also check the public galleries, in case we loaded it there first, so we reuse the same store.
                                this.accessibleGalleries.set(
                                    gallery.getID(),
                                    gallery,
                                );

                                // A project is never dropped from this device
                                // because this list omits it: the list is an index
                                // that can lag or lose entries, and doing so deleted
                                // creators' own open projects. A real removal clears
                                // the project's `gallery`, which its listener sees.
                            } else {
                                // user is only a how-to viewer, which means they have expanded scope access only
                                this.expandedScopeGalleries.set(
                                    gallery.getID(),
                                    gallery,
                                );
                            }
                        });

                        // Mirror the cloud truth into the local cache for next cold start.
                        this.cacheGalleriesLocally(synced);

                        // Remove the galleries that were removed from this query.
                        snapshot.docChanges().forEach((change) => {
                            // Removed? Delete the local cache of the gallery — but only
                            // if no other listener still matches it. See galleryQueryIDs.
                            if (change.type === 'removed') {
                                if (
                                    this.matchedByAnyGalleryQuery(change.doc.id)
                                )
                                    return;
                                this.accessibleGalleries.delete(change.doc.id);
                                this.expandedScopeGalleries.delete(
                                    change.doc.id,
                                );
                                if (this.IndexedDBSupported)
                                    void this.database.localDB.deleteGallery(
                                        change.doc.id,
                                    );
                            }
                        });

                        // Only when the SET of accessible galleries changed, since
                        // the listeners below filter on it; a gallery's content or
                        // metadata changing asks for nothing new.
                        const watchedKey = Array.from(
                            this.accessibleGalleries.keys(),
                        )
                            .sort()
                            .join(',');
                        if (watchedKey !== this.watchedGalleryKey) {
                            this.watchedGalleryKey = watchedKey;
                            // Characters are filtered by gallery too (#822), so their
                            // chunk listeners depend on the same set.
                            this.database.Characters.galleriesChanged();
                        }

                        // How-tos are filtered by gallery too, and unlike projects and
                        // characters they also follow `expandedScopeGalleries` — a
                        // viewer's read access is a grant on the gallery (#907). That
                        // set is deliberately outside the guard above: widening
                        // `watchedKey` to cover it would churn every project and
                        // character listener whenever a curator changes who a gallery
                        // is open to. `galleriesChanged` keeps its own gate over both
                        // maps, so this is a no-op unless the set it watches moved.
                        this.database.HowTos.galleriesChanged();
                        this.reevaluatePublicWatches();
                        this.database.HowTos.reevaluateWatches();

                        // Mark the database loaded.
                        this.status = 'loaded';
                        this.database.markSynced(
                            'galleries',
                            this.accessibleGalleries.size,
                        );
                    },
                    (error) => {
                        // Left as it was when the listener will start again.
                        if (!ended(error)) this.status = 'noaccess';
                        this.database.reportListenerError(
                            Domain.Galleries,
                            error,
                        );
                    },
                ),
            ),
        );
    }

    /** Whether any of the user's galleries listeners still matches this ID. */
    private matchedByAnyGalleryQuery(id: string): boolean {
        for (const ids of this.galleryQueryIDs.values())
            if (ids.has(id)) return true;
        return false;
    }

    getStatus() {
        return this.status;
    }

    /** Call the given function when the project with the given ID is involved in a gallery edit. */
    listen(projectID: string, listener: (gallery: Gallery) => void) {
        const current = this.listeners.get(projectID);
        if (current) current.add(listener);
        else this.listeners.set(projectID, new Set([listener]));
    }

    /** Stop calling the given function when the project with the given ID is involved in a gallery edit. */
    ignore(projectID: string, listener: (gallery: Gallery) => void) {
        const current = this.listeners.get(projectID);
        if (current) current.delete(listener);
    }

    /** Create a new gallery, with the given curators and creators, defaulting to the current user as curator and an empty list of creators.*/
    async create(
        locales: Locales,
        curators?: string[],
        creators?: string[],
        classid?: string,
    ): Promise<string | undefined> {
        const user = this.database.getUser();
        if (user === null) return undefined;

        if (firestore === undefined) return undefined;

        const id = uuidv4();
        const name: Record<string, string> = {};
        name[localeToString(locales.getLocale())] = locales.getMultilingualText(
            (l) => l.ui.gallery.untitled,
        );
        const description: Record<string, string> = {};
        description[localeToString(locales.getLocale())] = '';

        const gallery: SerializedGallery = {
            v: GallerySchemaLatestVersion,
            id,
            // Pathless until a curator claims one, which they may only do once
            // the gallery is public and approved. Both fields are server-owned;
            // firestore.rules refuses a create that arrives carrying either.
            path: null,
            pathAliases: [],
            name,
            description,
            words: [],
            projects: [],
            characters: [],
            curators: curators ?? [user.uid],
            creators: creators ?? [],
            public: false,
            // Private, so nothing has been asked of the moderators yet; the
            // galleryEdited trigger moves this to 'pending' if it goes public.
            moderation: 'unrequested',
            moderatedAt: null,
            flags: unknownFlags(),
            howTos: [],
            howToExpandedVisibility: false,
            howToExpandedGalleries: [],
            howToViewers: {},
            howToViewersFlat: [],
            howToGuidingQuestions: locales.getUnannotatedTexts(
                (l) => l.ui.howto.configuration.guidingQuestions.default,
            ),
            howToReactions: locales.getTextStructure(
                (l) => l.ui.howto.configuration.reactions.default,
            ),
        };

        // Save the gallery online, and then locally. Return when it's created.
        await this.edit(new Gallery(gallery), true);

        // Update the class to reference the newly created gallery.
        if (classid) {
            const group = await getClass(classid);
            if (group) {
                await updateClass(group.id, { galleries: arrayUnion(id) });
            } else console.error("Couldn't find class to update.");
        }

        return id;
    }

    /**
     * Get a gallery with this ID, saying why when there isn't one.
     *
     * 'missing' and 'unreachable' are genuinely different things to tell
     * someone — "this isn't here" versus "we couldn't go look" — and collapsing
     * them into `undefined` meant a timed-out read reported an accessible
     * gallery as nonexistent.
     *
     * A denied read maps to 'missing' on purpose: whether a private gallery
     * exists is not ours to reveal, so "doesn't exist or isn't public" is both
     * the true answer available to this viewer and the discreet one.
     */
    async find(id: string): Promise<GalleryResult> {
        // See if we have it cached.
        const cache = this.accessibleGalleries.get(id);
        if (cache) return { kind: 'found', gallery: cache };
        const expandedCache = this.expandedScopeGalleries.get(id);
        if (expandedCache) return { kind: 'found', gallery: expandedCache };

        // See if it's a public gallery.
        const publicGallery = this.publicGalleries.get(id);
        if (publicGallery) return { kind: 'found', gallery: publicGallery };

        // Didn't find it locally? See if we can read it from the database.
        // No backend at all means we never got to look, not that it's absent.
        if (firestore === undefined) return { kind: 'unreachable' };

        try {
            const galDoc = await this.database.read(
                getDoc(doc(firestore, GalleriesCollection, id)),
            );
            if (galDoc.exists()) {
                const gallery = deserializeGallery(galDoc.data());
                this.publicGalleries.set(id, gallery);
                return { kind: 'found', gallery };
            }
        } catch (err) {
            console.error(`Couldn't get gallery with ID ${id}:`, err);
            return this.database.isConnectivityError(err)
                ? { kind: 'unreachable' }
                : { kind: 'missing' };
        }

        // Read succeeded and the document isn't there.
        return { kind: 'missing' };
    }

    /** Whatever we already hold that answers to this folded path, by its current
     *  name or a superseded one. No network, and the only step that can answer
     *  for a curator's own private gallery — see {@link findPublicWhere}.
     *
     *  Takes an already-folded path so this file needn't import the fold, which
     *  would put the vanity-path modules on every page's import graph. The
     *  ladder that uses this lives in findGalleryByPath.ts, which only the
     *  gallery routes import. */
    getKnownByPath(folded: string): Gallery | undefined {
        for (const galleries of [
            this.accessibleGalleries,
            this.expandedScopeGalleries,
            this.publicGalleries,
        ])
            for (const gallery of galleries.values())
                if (
                    gallery.getPath() === folded ||
                    gallery.getPathAliases().includes(folded)
                )
                    return gallery;
        return undefined;
    }

    /**
     * The first public gallery matching a field clause.
     *
     * The `public == true` clause is not an optimization. Firestore evaluates a
     * query against its *potential* result set, so a query's own constraints
     * must imply the read rule — and the gallery read rule grants on
     * `resource.data.public`. Without it this is denied for everyone, a curator
     * included, which is why their own private gallery is answered by the local
     * scan instead.
     *
     * `limit(1)` and no `orderBy`, so Firestore serves both callers by merging
     * single-field indexes and firestore.indexes.json needs no composite.
     */
    async findPublicWhere(
        clause: QueryFieldFilterConstraint,
    ): Promise<GalleryResult> {
        if (firestore === undefined) return { kind: 'unreachable' };
        try {
            const results = await this.database.read(
                getDocs(
                    query(
                        collection(firestore, GalleriesCollection),
                        and(clause, where('public', '==', true)),
                        limit(1),
                    ),
                ),
            );
            const first = results.docs[0];
            if (first === undefined) return { kind: 'missing' };
            const gallery = deserializeGallery(first.data());
            this.publicGalleries.set(gallery.getID(), gallery);
            return { kind: 'found', gallery };
        } catch (err) {
            console.error("Couldn't resolve a gallery path:", err);
            return this.database.isConnectivityError(err)
                ? { kind: 'unreachable' }
                : { kind: 'missing' };
        }
    }

    /** Whatever we already hold for this ID, from any of the three maps. No
     *  network: callers that need to go look use {@link find}. */
    getKnown(id: string): Gallery | undefined {
        return (
            this.accessibleGalleries.get(id) ??
            this.expandedScopeGalleries.get(id) ??
            this.publicGalleries.get(id)
        );
    }

    /**
     * Whether we know this gallery to be public, which is what decides whether a
     * visitor may subscribe to its how-tos.
     *
     * `isPublic()` rather than `isListed()`: the security rules ask only whether
     * `public` is set, so gating on moderation approval too would blank a
     * legitimately public space that no moderator has looked at yet.
     */
    isKnownPublic(id: string): boolean {
        return this.getKnown(id)?.isPublic() === true;
    }

    /**
     * Watch a gallery and its how-tos on behalf of whoever is looking at it,
     * signed in or not (#1375).
     *
     * The three realtime listeners above are uid-scoped and torn down when there
     * is no user, so a signed-out visitor had no listener of any kind: nothing
     * ever re-ran their lookups, and one unanswered read left a public space
     * blank for the life of the page. This is the subscription that a visitor
     * gets instead — the same live, self-correcting view a member has.
     *
     * Returns the release, so a Svelte surface can hand it straight back:
     * `$effect(() => Galleries.watchPublic(id))`.
     */
    watchPublic(galleryID: string): () => void {
        return this.publicWatchers.watch(galleryID, () =>
            this.startPublicWatch(galleryID),
        );
    }

    /** Whether this gallery's document needs a subscription of its own, or is
     *  already delivered live by one of the uid-scoped listeners. */
    private shouldWatchGalleryDoc(galleryID: string): boolean {
        return !(
            this.accessibleGalleries.has(galleryID) ||
            this.expandedScopeGalleries.has(galleryID)
        );
    }

    private startPublicWatch(galleryID: string): () => void {
        // The how-to half runs whatever we decide about the gallery document:
        // a member already gets the gallery live but may still need the public
        // how-to query (see HowToDatabase.watchGallery).
        const unwatchHowTos = this.database.HowTos.watchGallery(galleryID);

        const release = () => {
            this.publicGalleryListening.delete(galleryID);
            unwatchHowTos();
        };

        if (firestore === undefined || !this.shouldWatchGalleryDoc(galleryID)) {
            this.publicGalleryListening.set(galleryID, false);
            return release;
        }

        this.publicGalleryListening.set(galleryID, true);
        this.publicWatchState.set(galleryID, 'watching');
        const unsubscribe = onSnapshot(
            doc(firestore, GalleriesCollection, galleryID),
            (snapshot) => {
                const gallery = parseGallery(snapshot.data());
                if (gallery === undefined) return;
                // Deliberately not cached to Dexie, matching `find`: that cache
                // is the creator's own galleries, and one being passed through
                // is not one of them.
                this.publicGalleries.set(galleryID, gallery);
                // Its `public` flag and its how-to list can both have changed,
                // and both decide what the how-to watch should be doing.
                this.database.HowTos.publicGalleryChanged(galleryID);
            },
            (error) => {
                // Not `reportListenerError`: a visitor being refused someone
                // else's gallery is not this creator's galleries domain failing,
                // and marking it failed would show them a broken sync.
                console.error(`Couldn't watch gallery ${galleryID}:`, error);
                const connectivity = this.database.isConnectivityError(error);
                this.publicWatchState.set(
                    galleryID,
                    connectivity ? 'unreachable' : 'denied',
                );
                if (connectivity) this.database.markFirebaseFailed();
            },
        );

        return () => {
            unsubscribe();
            this.publicWatchState.delete(galleryID);
            release();
        };
    }

    /**
     * Re-decide every live public watch, because who is signed in or what role
     * they have just changed. Only a watch whose answer actually moved is
     * restarted — this runs on every galleries snapshot, and restarting them all
     * would re-read every watched gallery whenever any gallery changed.
     *
     * Deliberately does not reach into `HowTos`: this runs from the constructor
     * by way of `registerRealtimeUpdates`, before `Database` has assigned that
     * field. The how-to half is re-decided beside every `galleriesChanged` call
     * instead, and on sign-out by `HowToDatabase.syncUser`.
     */
    reevaluatePublicWatches() {
        for (const galleryID of this.publicWatchers.keys())
            if (
                this.publicGalleryListening.get(galleryID) !==
                (firestore !== undefined &&
                    this.shouldWatchGalleryDoc(galleryID))
            )
                this.publicWatchers.restart(galleryID);
    }

    /** Get a gallery with this ID, for callers that treat "couldn't reach it"
     *  and "isn't there" the same way. See {@link find} when the difference is
     *  something the user should be told. */
    async get(id: string): Promise<Gallery | undefined> {
        const result = await this.find(id);
        return result.kind === 'found' ? result.gallery : undefined;
    }

    /** Update the given gallery in the cloud. */
    /** Wrap a cloud write so the save-status dialog reflects it; see
     *  {@link SaveTracker.trackSave}. */
    private trackSave(
        id: string,
        name: string | undefined,
        write: Promise<unknown>,
    ): Promise<boolean> {
        return this.saves.trackSave(id, name, write);
    }

    /** Re-attempt the cloud write for every gallery still marked unsaved (e.g.
     *  edits made offline before a reload). Called once the user is known
     *  (startSync) and on reconnect. A no-op when nothing is unsaved. */
    async flushUnsaved() {
        await this.saves.flushUnsaved();
    }

    /**
     * Build a fresh cloud write for one gallery; see {@link SaveTrackerHost}.
     * Replays are updates, and must omit the server's own fields for the reason
     * {@link GalleryServerOwnedFields} gives — a replay that re-sends a stale
     * `words` is denied again, which is exactly how a gallery got stuck unsaved
     * forever.
     *
     * Which is why it matters that `edit` adds a gallery to
     * `accessibleGalleries` only *after* awaiting its write: this returns
     * nothing for a gallery still being created, so a refused create is never
     * retried as a merge-update, which would create one missing the very fields
     * its own schema requires.
     */
    private rePush(id: string): RePush {
        if (firestore === undefined) return undefined;
        const db = firestore;
        const gallery = this.accessibleGalleries.get(id);
        if (gallery === undefined) return undefined;
        const data = toMergeUpdate(gallery, this.unsavedFrom.get(id));
        return {
            name: gallery.getName(this.database.Locales.getLocaleSet()),
            write: setDoc(doc(db, GalleriesCollection, id), data, {
                merge: true,
            }),
        };
    }

    async edit(gallery: Gallery, creating = false) {
        if (firestore === undefined) return undefined;

        // Refuse a write that would exceed Firestore's 1 MiB document limit,
        // surfacing a banner rather than an opaque cloud rejection.
        if (exceedsDocLimit(gallery.data)) {
            this.database.reportBanner((l) => l.ui.banner.saveTooLarge);
            return undefined;
        }

        // Write FIRST, then reflect it locally. We must not add the gallery to
        // `accessibleGalleries` before its doc exists server-side: that map
        // feeds the projects `where('gallery', 'in', ...)` query, whose security
        // rule does `get(/galleries/<id>)` — referencing a not-yet-written
        // gallery makes the rule error and fails the whole projects query.
        // Queue behind any write already in flight for this gallery rather than
        // issuing a second one alongside it — see `writing`. The `setDoc` is
        // built inside the `then` so it isn't sent until its turn, and a failed
        // earlier write is swallowed here so it can't block this one (its own
        // caller has already been told, through trackSave).
        const id = gallery.getID();
        // What the gallery was before the edits not yet saved, so that this
        // write and any retry of it can say what changed.
        const known = this.accessibleGalleries.get(id);
        if (!creating && known !== undefined && !this.unsavedFrom.has(id))
            this.unsavedFrom.set(id, known);
        const previous = this.unsavedFrom.get(id);
        // Captured because the guard above doesn't narrow inside the callback,
        // the same reason `flushUnsaved` takes its own `db`.
        const db = firestore;
        const queued = (this.writing.get(id) ?? Promise.resolve())
            .catch(() => undefined)
            .then(() => {
                const reference = doc(db, GalleriesCollection, id);
                // Creating writes the whole document, so a new gallery is born
                // complete — `allow create` has no unchanged-fields test to
                // trip. Updating omits the server's fields and merges, which is
                // what the rule asks for: absent from the write, so the
                // comparison is trivially satisfied, and preserved on the
                // document because merge only replaces the keys it is given.
                if (creating) return setDoc(reference, gallery.data);
                return setDoc(reference, toMergeUpdate(gallery, previous), {
                    merge: true,
                });
            });
        this.writing.set(id, queued);
        try {
            const saved = await this.trackSave(
                id,
                gallery.getName(this.database.Locales.getLocaleSet()),
                queued,
            );
            if (saved) this.unsavedFrom.delete(id);
        } finally {
            // Only clear it if nothing else has queued behind us in the interim.
            if (this.writing.get(id) === queued) this.writing.delete(id);
        }

        // Now add/update it in the accessible map (a user can only edit
        // galleries they curate/create, so it belongs there). We do this
        // explicitly rather than waiting for the realtime listener, because the
        // listener skips galleries with unsaved local edits — a brand-new
        // gallery would otherwise never appear (e.g. empty gallery chooser).
        this.accessibleGalleries.set(gallery.getID(), gallery);
        this.expandedScopeGalleries.delete(gallery.getID());

        // Mirror to the local cache so the gallery survives a reload even while
        // its dirty flag is pending: the realtime listener skips dirty galleries
        // (and so doesn't cache them), so without this a just-created gallery
        // could vanish on reload — not in the cache to hydrate, skipped by the
        // listener, and unrecoverable by flushUnsaved.
        this.cacheGalleriesLocally([gallery]);

        // Notify all project listeners about the gallery updated.
        for (const project of gallery.getProjects()) {
            const listeners = this.listeners.get(project);
            if (listeners) listeners.forEach((listener) => listener(gallery));
        }
    }

    /** Reflect a how-to's addition or removal in the local copy of its gallery,
     *  once the write it mirrors has landed. The gallery half of the batch is an
     *  arrayUnion/arrayRemove, so it otherwise reaches this client only through
     *  the listener — which skips a gallery with an unsaved local edit, leaving
     *  the drafts list waiting on a snapshot that may never come. Never mirror
     *  before the ack: offline that would advertise a how-to with no document. */
    mirrorHowToMembership(gallery: Gallery, howToID: string, added: boolean) {
        const id = gallery.getID();
        const revised = added
            ? gallery.withHowTo(howToID)
            : gallery.withoutHowTo(howToID);
        // Wherever we hold it, including the by-ID cache a direct read fills.
        if (this.accessibleGalleries.has(id))
            this.accessibleGalleries.set(id, revised);
        else if (this.expandedScopeGalleries.has(id))
            this.expandedScopeGalleries.set(id, revised);
        else if (this.publicGalleries.has(id))
            this.publicGalleries.set(id, revised);
        else return; // Hold no copy? Nothing to keep in sync.
        void this.cacheGalleriesLocally([revised]);
    }

    async delete(gallery: Gallery) {
        if (firestore === undefined) return undefined;
        const user = this.database.getUser();
        if (user === null) return undefined;

        // This compound delete isn't a single transaction; each step surfaces
        // its own failure (removeProjectFromGallery / deleteHowTo show their own
        // banners). The UI disables the delete button while offline, so the
        // common offline case never reaches here; the guards below are for a
        // connection that drops mid-operation. We await every step (the how-to
        // deletes used to run un-awaited via forEach(async)) so they actually
        // complete in order before we remove the gallery doc itself.

        // Remove all projects from the gallery.
        for (const projectID of gallery.getProjects()) {
            const project = await (
                await this.database.loadProjects()
            ).get(projectID);
            if (project) await this.removeProjectFromGallery(project);
        }

        // Clear the gallery from every character in it. A character outlives
        // its gallery exactly as a project does — only its membership goes.
        // Character-side only, since the gallery doc is about to be deleted.
        for (const characterID of gallery.getCharacters()) {
            const character =
                await this.database.Characters.getByID(characterID);
            if (character)
                await this.database.Characters.updateCharacter(
                    { ...character, gallery: null, updated: Date.now() },
                    true,
                );
        }

        // Delete the how-tos whose home is this gallery. A repost is someone
        // else's how-to shown here (#1065): deleting it would destroy the
        // original, which its creator may do from here too, so it is skipped
        // and the galleryEdited trigger takes this gallery out of its reposts.
        // Not knowing which a how-to is means not deleting the gallery yet.
        for (const howToID of gallery.getHowTos()) {
            const howTo = await this.database.HowTos.getHowTo(howToID);
            if (howTo === false) {
                this.database.reportBanner((l) => l.ui.banner.deleteFailed);
                return undefined;
            }
            if (howTo && howTo.getHowToGalleryId() !== gallery.getID())
                continue;
            await this.database.HowTos.deleteHowTo(howToID, gallery);
        }

        // Remove the gallery from any classes it is in. Wrap the read so it
        // fails fast instead of hanging; if we can't read the classes, abort
        // before deleting the gallery doc rather than leaving dangling links.
        let classes;
        try {
            classes = await this.database.read(
                getDocs(
                    query(
                        collection(firestore, ClassesCollection),
                        where('galleries', 'array-contains', gallery.getID()),
                    ),
                ),
            );
        } catch (err) {
            this.database.reportBanner((l) => l.ui.banner.deleteFailed, err);
            return undefined;
        }
        for (const classDoc of classes.docs) {
            const group = ClassSchema.parse(classDoc.data());
            await updateClass(group.id, {
                galleries: arrayRemove(gallery.getID()),
            });
        }

        // Delete the gallery document now that the projects are removed.
        // Confirm-then-remove: only forget local tracking (incl. the durable
        // dirty row) once the cloud delete lands; on failure surface a banner
        // and keep the gallery so the user can retry.
        try {
            await this.database.write(
                deleteDoc(doc(firestore, GalleriesCollection, gallery.getID())),
            );
        } catch (err) {
            this.database.reportBanner((l) => l.ui.banner.deleteFailed, err);
            return undefined;
        }
        this.saves.forget(gallery.getID());
    }

    // Add the given project to the given gallery ID, or remove it if the gallery ID is undefined.
    async addProject(project: Project, galleryID: string) {
        if (firestore === undefined || galleryID === undefined) return;

        // Find the gallery.
        const gallery = await this.get(galleryID);
        if (gallery === undefined) return;

        const projectID = project.getID();
        const oldGalleryID = project.getGallery();

        // Update the in-memory project to reflect the new gallery. Pass persist=false
        // so we can include the project doc write in our atomic batch below rather than
        // letting the project history's separate persist() race with it.
        const editResult = await (
            await this.database.loadProjects()
        ).edit(
            this.latest(project).withGallery(galleryID),
            false,
            false,
            false,
            'immediate',
        );
        if (editResult !== undefined) return;

        // Get the just-edited project so we can serialize its latest form into the batch.
        const updated =
            this.database.MaybeProjects?.getHistory(projectID)?.getCurrent();
        if (updated === undefined) return;

        // If a concurrent share/unshare ran between our history edit and now,
        // history.current will reflect that newer intent. Bail so the latest call
        // wins. This collapses the double-fire from the Options widget (its
        // onpointerdown + onchange both call this) and absorbs click-and-correct
        // sequences within a single event-loop turn.
        if (updated.getGallery() !== galleryID) return;

        // Single atomic batch: write the project doc and mutate both gallery projects
        // arrays. arrayUnion/arrayRemove are atomic at the field level on the server,
        // so concurrent shares to the same gallery accumulate rather than clobber.
        const batch = writeBatch(firestore);
        batch.set(
            doc(firestore, Domain.Projects, projectID),
            updated.asPersisted().serialize(),
        );
        // Its card says which gallery it is in, so it changes with it.
        batch.set(
            doc(firestore, ProjectCardsCollection, projectID),
            updated.getCard(),
        );
        batch.update(doc(firestore, GalleriesCollection, galleryID), {
            projects: arrayUnion(projectID),
        });
        if (oldGalleryID !== null && oldGalleryID !== galleryID) {
            batch.update(doc(firestore, GalleriesCollection, oldGalleryID), {
                projects: arrayRemove(projectID),
            });
        }
        // Mirror the membership locally so the UI updates immediately and the
        // (now dirty) gallery doc carries the change on replay.
        this.applyLocalProjectMembership(projectID, galleryID, oldGalleryID);

        // Route the commit through trackSave (fire-and-forget): it catches a
        // failure, surfaces a SaveError in the save-status dialog, and marks the
        // gallery dirty so flushUnsaved replays it. The old bare
        // `await track(commit())` could hang offline (a commit resolves only on
        // server ack), reject unhandled, and silently drop the share. The
        // project doc is the source of truth for membership, so mark its history
        // saved on success or re-persist it on failure. (A failed *move* doesn't
        // replay the old gallery's array-remove, but project.gallery — the
        // source of truth — stays correct.)
        const galleryName = this.accessibleGalleries
            .get(galleryID)
            ?.getName(this.database.Locales.getLocaleSet());
        void this.trackSave(galleryID, galleryName, batch.commit()).then(
            (ok) => {
                if (ok) this.database.MaybeProjects?.confirmSent(updated);
                else this.database.MaybeProjects?.saveSoon();
            },
        );
    }

    /** The version of a project being edited here, if there is one. A caller's
     *  copy can be older than it, and editing from an older copy would put its
     *  code back over whatever was typed since. */
    private latest(project: Project): Project {
        return (
            this.database.MaybeProjects?.getHistory(
                project.getID(),
            )?.getCurrent() ?? project
        );
    }

    /** Whether the project is this account's to save, not only to curate. */
    private contributesTo(project: Project): boolean {
        const uid = this.database.getUserID();
        return (
            project.getOwner() === null ||
            (uid !== null && project.hasContributor(uid))
        );
    }

    /** Take someone else's project out of a gallery this account curates. A
     *  curator may not save the project, so this sends only the fields the
     *  rules let one change; the stamps and timestamp make the owner's device
     *  take the removal instead of saving the old gallery back. */
    private async removeAsCurator(project: Project, galleryID: string) {
        if (firestore === undefined) return;
        const id = project.getID();
        const { stamps, timestamp } = project
            .withGallery(null)
            .bumpStampsFrom(project, this.database.getWriterID())
            .withNewTime()
            .serialize();
        const store = firestore;
        const removal = (withCard: boolean) => {
            const batch = writeBatch(store);
            batch.update(doc(store, Domain.Projects, id), {
                gallery: null,
                stamps,
                timestamp,
            });
            // Merged, so a project that has no card yet is still removed; a
            // card holding only this is treated as missing until its owner's
            // next visit.
            if (withCard)
                batch.set(
                    doc(store, ProjectCardsCollection, id),
                    { gallery: null },
                    { merge: true },
                );
            batch.update(doc(store, GalleriesCollection, galleryID), {
                projects: arrayRemove(id),
            });
            return batch.commit();
        };
        this.applyLocalProjectMembership(id, null, galleryID);
        // A card already behind its project refuses the batch it is in, so
        // the removal goes again without it; its owner's next visit mends it.
        await this.trackSave(
            galleryID,
            undefined,
            removal(true).catch((error: unknown) => {
                if (!isPermanentSaveError(error)) throw error;
                return removal(false);
            }),
        );
        // Its curators are no longer in the conversation about it, and this
        // session, which holds no copy of the project, is the one that knows.
        void this.database.Chats.resync(id);
    }

    // Remove the project from the gallery that it's in.
    async removeProject(project: Project, galleryID: string | null) {
        if (firestore === undefined) return;

        const projectID = project.getID();
        const targetGalleryID = galleryID ?? project.getGallery();

        // Someone who only curates the gallery sends the one change they may.
        if (targetGalleryID !== null && !this.contributesTo(project))
            return this.removeAsCurator(project, targetGalleryID);

        // Update the in-memory project to clear its gallery field (no persist; batched below).
        const editResult = await (
            await this.database.loadProjects()
        ).edit(
            this.latest(project).withGallery(null),
            false,
            false,
            false,
            'immediate',
        );
        if (editResult !== undefined) return;

        const updated =
            this.database.MaybeProjects?.getHistory(projectID)?.getCurrent();
        if (updated === undefined) return;

        // Same race-collapsing check as addProject: if a concurrent share ran after
        // our history edit, history.current will hold a non-null gallery and we
        // should yield to that newer call rather than overwriting it.
        if (updated.getGallery() !== null) return;

        // Atomic batch: clear project.gallery and remove from the gallery's projects array.
        const batch = writeBatch(firestore);
        batch.set(
            doc(firestore, Domain.Projects, projectID),
            updated.asPersisted().serialize(),
        );
        // Its card says which gallery it is in, so it changes with it.
        batch.set(
            doc(firestore, ProjectCardsCollection, projectID),
            updated.getCard(),
        );
        if (targetGalleryID !== null) {
            batch.update(doc(firestore, GalleriesCollection, targetGalleryID), {
                projects: arrayRemove(projectID),
            });
        }
        // See addProject. Fire-and-forget through trackSave so a failed/offline
        // removal is caught, surfaced, and replayable rather than hanging or
        // silently lost.
        if (targetGalleryID !== null) {
            this.applyLocalProjectMembership(projectID, null, targetGalleryID);
            const galleryName = this.accessibleGalleries
                .get(targetGalleryID)
                ?.getName(this.database.Locales.getLocaleSet());
            void this.trackSave(
                targetGalleryID,
                galleryName,
                batch.commit(),
            ).then((ok) => {
                if (ok) this.database.MaybeProjects?.confirmSent(updated);
                else this.database.MaybeProjects?.saveSoon();
            });
        } else {
            // No gallery doc in the batch — it's just the project write; let the
            // project's own persistence replay it on failure.
            void this.database
                .track(batch.commit())
                .then(() => this.database.MaybeProjects?.confirmSent(updated))
                .catch(() => this.database.MaybeProjects?.saveSoon());
        }
    }

    // Remove the project from whatever gallery it is in, but only the project side
    // (used by gallery deletion, where the gallery doc itself is about to be deleted).
    async removeProjectFromGallery(project: Project) {
        const galleryID = project.getGallery();
        if (galleryID !== null && !this.contributesTo(project))
            return this.removeAsCurator(project, galleryID);
        await (
            await this.database.loadProjects()
        ).edit(
            this.latest(project).withGallery(null),
            false,
            true,
            false,
            'immediate',
        );
    }

    /**
     * Reflect a project's gallery-membership change in the local accessibleGalleries
     * cache and notify any project listeners. Avoids waiting on the realtime listener
     * to round-trip from the server.
     */
    private applyLocalProjectMembership(
        projectID: string,
        addedTo: string | null,
        removedFrom: string | null,
    ) {
        if (addedTo !== null) {
            const cached = this.accessibleGalleries.get(addedTo);
            if (cached) {
                const updated = cached.withProject(projectID);
                this.accessibleGalleries.set(addedTo, updated);
                this.listeners
                    .get(projectID)
                    ?.forEach((listener) => listener(updated));
            }
        }
        if (removedFrom !== null && removedFrom !== addedTo) {
            const cached = this.accessibleGalleries.get(removedFrom);
            if (cached) {
                const updated = cached.withoutProject(projectID);
                this.accessibleGalleries.set(removedFrom, updated);
                this.listeners
                    .get(projectID)
                    ?.forEach((listener) => listener(updated));
            }
        }
    }

    /**
     * Put the given character in the given gallery, moving it out of whichever
     * one it was in (#822).
     *
     * Structurally the same as addProject, and for the same reasons: the
     * character document's `gallery` field is the source of truth for
     * membership and the gallery's `characters` array is the index built from
     * it, so both are written in one batch, with arrayUnion/arrayRemove so two
     * students sharing at once accumulate rather than clobber.
     */
    async addCharacter(character: Character, galleryID: string) {
        if (firestore === undefined) return;

        // Find the gallery.
        const gallery = await this.get(galleryID);
        if (gallery === undefined) return;

        const characterID = character.id;
        const oldGalleryID = character.gallery ?? null;
        if (oldGalleryID === galleryID) return;

        // Update the in-memory character first, without persisting: the
        // character database's own debounced save would otherwise race the
        // batch below and write a copy without the new gallery.
        const updated: Character = {
            ...character,
            gallery: galleryID,
            updated: Date.now(),
        };
        await this.database.Characters.updateCharacter(updated, false);

        // If a concurrent share ran between that edit and now, the in-memory
        // copy reflects the newer intent; let it win rather than overwriting
        // it. This is what collapses the Options widget's double fire
        // (onpointerdown and onchange both call this) and click-and-correct
        // sequences within one event-loop turn.
        const current = this.database.Characters.byID.get(characterID);
        if (current == null || (current.gallery ?? null) !== galleryID) return;

        const batch = writeBatch(firestore);
        batch.set(doc(firestore, Domain.Characters, characterID), current);
        batch.update(doc(firestore, GalleriesCollection, galleryID), {
            characters: arrayUnion(characterID),
        });
        if (oldGalleryID !== null)
            batch.update(doc(firestore, GalleriesCollection, oldGalleryID), {
                characters: arrayRemove(characterID),
            });

        this.applyLocalCharacterMembership(
            characterID,
            galleryID,
            oldGalleryID,
        );

        const galleryName = this.accessibleGalleries
            .get(galleryID)
            ?.getName(this.database.Locales.getLocaleSet());
        void this.trackSave(galleryID, galleryName, batch.commit());
    }

    /** Take the given character out of the gallery it's in. */
    async removeCharacter(character: Character, galleryID: string | null) {
        if (firestore === undefined) return;

        const characterID = character.id;
        const targetGalleryID = galleryID ?? character.gallery ?? null;

        const updated: Character = {
            ...character,
            gallery: null,
            updated: Date.now(),
        };
        await this.database.Characters.updateCharacter(updated, false);

        // Same race-collapsing check as addCharacter.
        const current = this.database.Characters.byID.get(characterID);
        if (current == null || (current.gallery ?? null) !== null) return;

        const batch = writeBatch(firestore);
        batch.set(doc(firestore, Domain.Characters, characterID), current);
        if (targetGalleryID !== null)
            batch.update(doc(firestore, GalleriesCollection, targetGalleryID), {
                characters: arrayRemove(characterID),
            });

        if (targetGalleryID === null) {
            void this.database.track(batch.commit());
            return;
        }

        this.applyLocalCharacterMembership(characterID, null, targetGalleryID);
        const galleryName = this.accessibleGalleries
            .get(targetGalleryID)
            ?.getName(this.database.Locales.getLocaleSet());
        void this.trackSave(targetGalleryID, galleryName, batch.commit());
    }

    /**
     * Reflect a character's gallery-membership change in the local
     * accessibleGalleries cache, so the UI updates without waiting for the
     * realtime listener to round-trip. The project version also notifies
     * per-project listeners; nothing listens per character.
     */
    private applyLocalCharacterMembership(
        characterID: string,
        addedTo: string | null,
        removedFrom: string | null,
    ) {
        if (addedTo !== null) {
            const cached = this.accessibleGalleries.get(addedTo);
            if (cached)
                this.accessibleGalleries.set(
                    addedTo,
                    cached.withCharacter(characterID),
                );
        }
        if (removedFrom !== null && removedFrom !== addedTo) {
            const cached = this.accessibleGalleries.get(removedFrom);
            if (cached)
                this.accessibleGalleries.set(
                    removedFrom,
                    cached.withoutCharacter(characterID),
                );
        }
    }

    // Remove the given creator from the gallery, and all of their projects.
    async removeCreator(gallery: Gallery, uid: string) {
        await this.removeCreatorOrCurator(gallery, uid, 'creators');
    }

    // Remove the given curator from the gallery, and all of their projects.
    async removeCurator(gallery: Gallery, uid: string) {
        await this.removeCreatorOrCurator(gallery, uid, 'curators');
    }

    /**
     * Shared implementation for removing a creator or curator from a gallery.
     * Atomically:
     *   - clears `gallery` on every project in the gallery owned by uid,
     *   - removes those project IDs from the gallery's `projects` array,
     *   - removes uid from the gallery's `creators` or `curators` array.
     *
     * Uses arrayRemove on both the projects array and the role array, so
     * concurrent additions to either by other writers (e.g., another student
     * sharing a new project while this removal runs) aren't clobbered.
     */
    private async removeCreatorOrCurator(
        gallery: Gallery,
        uid: string,
        role: 'creators' | 'curators',
    ) {
        if (firestore === undefined) return;

        // Identify the projects in the gallery whose owner is uid; those will
        // have their `gallery` field cleared. Projects owned by anyone else
        // stay where they are.
        const projectsToRemove: string[] = [];
        const removed = new Map<string, Project>();
        for (const projectID of gallery.getProjects()) {
            try {
                const project = await (
                    await this.database.loadProjects()
                ).get(projectID);
                if (project !== undefined && project.getOwner() === uid) {
                    projectsToRemove.push(projectID);
                    removed.set(projectID, project);
                }
            } catch (err) {
                console.error(err);
            }
        }

        // The same for their characters (#822): what a departing member shared
        // leaves with them, whichever kind of work it is.
        const charactersToRemove: string[] = [];
        for (const characterID of gallery.getCharacters()) {
            try {
                const character =
                    await this.database.Characters.getByID(characterID);
                if (character != null && character.owner === uid)
                    charactersToRemove.push(characterID);
            } catch (err) {
                console.error(err);
            }
        }

        const store = firestore;
        const removal = (withCards: boolean) => {
            const batch = writeBatch(store);
            for (const [index, projectID] of projectsToRemove.entries()) {
                const project = removed.get(projectID);
                // Stamped, like a curator's removal of one project, so the
                // owner's device takes it and does not save the gallery back.
                const { stamps, timestamp } =
                    project === undefined
                        ? { stamps: undefined, timestamp: undefined }
                        : project
                              .withGallery(null)
                              .bumpStampsFrom(
                                  project,
                                  this.database.getWriterID(),
                              )
                              .withNewTime()
                              .serialize();
                batch.update(doc(store, Domain.Projects, projectID), {
                    gallery: null,
                    ...(stamps === undefined ? {} : { stamps, timestamp }),
                });
                // Each card costs the rules a read of its project, so only as
                // many as one batch may carry; the owner's next visit repairs
                // the rest.
                if (withCards && index < MAX_BATCH_LOOKUPS)
                    batch.set(
                        doc(store, ProjectCardsCollection, projectID),
                        { gallery: null },
                        { merge: true },
                    );
            }
            for (const characterID of charactersToRemove) {
                batch.update(doc(store, Domain.Characters, characterID), {
                    gallery: null,
                });
            }
            batch.update(
                doc(store, GalleriesCollection, gallery.getID()),
                galleryUpdate,
            );
            return batch.commit();
        };
        const galleryUpdate: Record<string, unknown> = {
            [role]: arrayRemove(uid),
        };
        if (projectsToRemove.length > 0) {
            galleryUpdate.projects = arrayRemove(...projectsToRemove);
        }
        if (charactersToRemove.length > 0) {
            galleryUpdate.characters = arrayRemove(...charactersToRemove);
        }
        // A card already behind its project refuses the batch it is in, so
        // the removal goes again without them.
        await this.database.track(
            removal(true).catch((error: unknown) => {
                if (!isPermanentSaveError(error)) throw error;
                return removal(false);
            }),
        );

        // Mirror the gallery change in the local cache so the UI updates
        // immediately. Project history caches will refresh via the realtime
        // listener.
        const cached = this.accessibleGalleries.get(gallery.getID());
        if (cached) {
            let updated =
                role === 'creators'
                    ? cached.withoutCreator(uid)
                    : cached.withoutCurator(uid);
            for (const projectID of projectsToRemove)
                updated = updated.withoutProject(projectID);
            for (const characterID of charactersToRemove)
                updated = updated.withoutCharacter(characterID);
            this.accessibleGalleries.set(gallery.getID(), updated);
        }
    }

    clean() {
        // Stop listening if we're unmounting.
        for (const unsubscribe of this.galleriesQueryUnsubscribes)
            unsubscribe();
        this.galleriesQueryUnsubscribes = [];
        this.galleryQueryIDs.clear();
        // The page is going away, so the public watches go too — unlike a sign
        // out, which leaves a visitor still reading.
        this.publicWatchers.stopAll();
    }
}
