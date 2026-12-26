import { heldForPII } from '#db/projects/heldForPII.ts';
import { localeToString } from '#locale/Locale.ts';
import {
    Locales,
    SaveFailureReason,
    SaveStatus,
    type Database,
    type SaveCounts,
    type SaveFailure,
} from '#db/Database.ts';
import { Domain } from '#db/Domains.ts';
import { ensureAuth, firestore } from '#db/firebase.ts';
import { isProxySession } from '#db/proxySession.ts';
import firebaseErrorDetail from '#db/firebaseErrorDetail.ts';
import { arrivals, Seen } from '#db/changed.ts';
import { MAX_BATCH_LOOKUPS } from '#db/firestoreLimits.ts';
import isQuotaError from '#db/isQuotaError.ts';
import { chunkWrites, serializedByteSize } from '#db/projects/chunkWrites.ts';
import {
    ProjectCardsCollection,
    type ProjectCard,
} from '#db/projects/projectCard.ts';
import {
    cardWrite,
    planCardRepairs,
    PreviewCardHoldMs,
    sentCard,
    type SentCard,
} from '#db/projects/cardLedger.ts';
import oneAtATime from '#db/projects/oneAtATime.ts';
import nextSaveRetryDelay, {
    nextSaveDelay,
    reconnectDelay,
} from '#db/projects/saveRetry.ts';
import { shouldReplayRemotePlainCode } from '#db/projects/crdtFold.ts';
import { EditFailure } from '#db/projects/EditFailure.ts';
import {
    withNameSuffix,
    withoutLoneLanguage,
} from '#db/projects/getLocalizedProjectName.ts';
import isSweepable from '#db/projects/isSweepable.ts';
import { reconcileSources } from '#db/projects/reconcileSources.ts';
import { planWipe } from '#db/projects/setAside.ts';
import { unknownFlags } from '#db/projects/Moderation.ts';
import { buildKeywordIndex } from '#parser/Keywords.ts';
import { PresenceTracker } from '#db/projects/PresenceTracker.svelte.ts';
import Project from '#db/projects/Project.ts';
import { kitsNeededBy, resolveKits } from '#db/kits/resolveKits.ts';
import { dependencyKey } from '#nodes/Borrow.ts';
import ProjectCRDT, {
    base64ToBytes as decodeCRDTSnapshot,
} from '#db/projects/ProjectCRDT.ts';
import {
    PersistenceType,
    ProjectHistory,
} from '#db/projects/ProjectHistory.svelte.ts';
import {
    needsSchemaUpgrade,
    ProjectSchema,
    upgradeProject,
    type ProjectID,
    type SerializedProject,
    SerializedProjectUnknownVersionSchema,
    type SerializedProjectUnknownVersion,
} from '#db/projects/ProjectSchemas.ts';
import YjsFirestoreProvider from '#db/projects/YjsFirestoreProvider.ts';
import supportsIndexedDB from '#db/supportsIndexedDB.ts';
import { WordplayDexie } from '#db/WordplayDexie.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type Node from '#nodes/Node.ts';
import Source from '#nodes/Source.ts';
import { REMIX_SYMBOL } from '#parser/Symbols.ts';
import { must } from '#util/nullable.ts';
import type { Observable } from 'dexie';
import { FirebaseError } from 'firebase/app';
import type { User } from 'firebase/auth';
import {
    deleteDoc,
    collection,
    doc,
    getDoc,
    getDocs,
    limit,
    onSnapshot,
    orderBy,
    query,
    setDoc,
    where,
    type QueryFieldFilterConstraint,
    writeBatch,
    type DocumentData,
    type QuerySnapshot,
    type Unsubscribe,
} from 'firebase/firestore';
import { SvelteMap } from 'svelte/reactivity';
import isListedFor from '#db/projects/isListedFor.ts';
import { ExamplePrefix, getExample } from '../../examples/examples';

/**
 * The ways a project reaches its user directly, one listener each.
 *
 * Firestore allows a single `array-contains` per query — inside an `or()` too —
 * so these cannot be one disjunction. Keep them separate when adding a new way
 * to share a project, and bump nothing else: `expectedProjectListeners` counts
 * this list and the deletion sweep unions by `key`.
 */
const BaseClauses: {
    key: string;
    constraint: (user: User) => QueryFieldFilterConstraint;
}[] = [
    { key: 'base', constraint: (user) => where('owner', '==', user.uid) },
    {
        key: 'base-collaborator',
        constraint: (user) =>
            where('collaborators', 'array-contains', user.uid),
    },
    {
        key: 'base-commenter',
        constraint: (user) => where('commenters', 'array-contains', user.uid),
    },
    {
        key: 'base-viewer',
        constraint: (user) => where('viewers', 'array-contains', user.uid),
    },
];

/** The name of the projects collection in Firebase */
export const ProjectsCollection = Domain.Projects;

/**
 * Projects shouldn't be larger than 1,048,576 bytes, the Firestore document limit.
 */
export const MAX_PROJECT_BYTE_SIZE = 1048576;

/** One project queued for a cloud write: the history to mark saved, the exact
 *  version we sent (for the identity check), the document, and its size. */
type WriteEntry = {
    history: ProjectHistory;
    sentVersion: Project;
    serialized: SerializedProject;
    bytes: number;
    /** The project's card, when this save has to carry it. */
    card: ProjectCard | undefined;
    /** Documents the rules read to allow this entry: a card's rule reads its project. */
    lookups: number;
};

/** `sessionStorage` key under which the per-tab session id is persisted so
 *  it survives reloads of the same tab. See {@link ProjectsDatabase.sessionID}. */
const SessionIDStorageKey = 'wordplay.sessionID';

/** What one {@link ProjectsDatabase.persist} call did, for the dev-only trace
 *  below. Every field answers a distinct "why is this still unsaved?": whether
 *  we had a cloud target at all, how many histories each filter dropped, and —
 *  once committed — how many were actually marked saved versus left dirty by
 *  the sent-version identity guard. */
type PersistTrace = {
    hasFirestore: boolean;
    signedIn: boolean;
    online: number;
    unsaved: number;
    sendable: number;
    chunks: number;
    commits: string[];
    marked: number;
    skippedByIdentityGuard: number;
    failures: number;
};

/** Trace a persist() round in `vite dev` only. The save-status UI reports a
 *  single status for the whole app, which can read "saved" while individual
 *  histories stay dirty; this prints the per-round breakdown that distinguishes
 *  a skipped cloud write from a hung commit, a rejected commit, or a commit
 *  that succeeded but re-dirtied. */
function tracePersist(trace: PersistTrace) {
    if (!import.meta.hot) return;
    // Stay quiet on healthy rounds — persist() runs about once a second while
    // someone is typing, and a line per round would bury the interesting ones.
    // Anything left unsaved or failed is what's worth seeing.
    if (trace.unsaved === 0 && trace.failures === 0) return;
    // console.log, not console.debug: debug maps to DevTools' "Verbose" level,
    // which is filtered out by default, so the trace looks like it never ran.
    console.log('[persist]', trace);
}

export default class ProjectsDatabase {
    /** The database that manages this */
    readonly database: Database;

    /** The shared IndexedDB local store, owned by `Database`. */
    readonly localDB: WordplayDexie;

    /** Wether this is in a browser with indexed db support */
    readonly IndexedDBSupported = supportsIndexedDB();

    /** The local live query that we listen to for cross-tab local changes */
    private editableProjects: Observable<SerializedProject[]> | undefined =
        undefined;

    /** An in-memory index of project histories by project ID. Populated on load, synced with local IndexedDB and cloud Firestore, when available. */
    private projectHistories: SvelteMap<string, ProjectHistory> =
        new SvelteMap();

    /** Save-state counts for the save-status dialog, over the user's
     *  cloud-bound (Online) projects only. We deliberately exclude
     *  PersistenceType.Local projects — those are tutorial scratch that lives
     *  only on this device and never syncs, so counting them would inflate "on
     *  this device" past "in the cloud" with projects that intentionally never
     *  upload (the confusing 69-vs-61 discrepancy). `device` is every Online
     *  project held locally, `cloud` those confirmed saved online, `unsaved`
     *  those with edits not yet saved; device = cloud + unsaved. Reactive via
     *  the SvelteMap + `$state` save flags on each ProjectHistory. */
    readonly saveCounts: SaveCounts = $derived.by(() => {
        const online = Array.from(this.projectHistories.values()).filter(
            (h) => h.getPersisted() === PersistenceType.Online,
        );
        return {
            device: online.length,
            cloud: online.filter((h) => !h.isUnsaved()).length,
            unsaved: online.filter((h) => h.isUnsaved()).length,
        };
    });

    /** The latest versions of all projects, except ephemeral examples, which belong to no one's list */
    readonly currentProjects: Project[] = $derived(
        Array.from(this.projectHistories.values())
            .filter(
                (history) => history.getPersisted() !== PersistenceType.None,
            )
            .map((history) => history.getCurrent()),
    );

    /** Whose projects the lists show: the signed-in creator, or while nobody is
     *  signed in, whoever last was on this device. State rather than a read of
     *  the database's user, which isn't reactive, so the lists follow sign-in;
     *  read at the moment the cache hydrated, signed out, they kept every
     *  cached project, classmates' included, for the rest of the session. */
    private listUser: string | null = $state(null);

    /** A store of all user editable projects stored in projectsDB. Derived from editable projects above. */
    readonly allEditableProjects: Project[] = $derived(
        this.currentProjects.filter((project) =>
            isListedFor(project, this.listUser),
        ),
    );

    /** A store of all archived projects stored in projectsDB. Derived from editable projects above. */
    readonly allArchivedProjects: Project[] = $derived(
        this.currentProjects.filter((project) => project.isArchived()),
    );

    /** A cache of read only projects, by project ID. */
    readonly readonlyProjects: SvelteMap<string, Project | undefined> =
        new SvelteMap();

    /** In-flight remix lookups, keyed by source project ID. See
     *  {@link ProjectsDatabase.getRemixes} for why these have to be
     *  deduplicated, and why they aren't retained past settling. A plain Map,
     *  not a SvelteMap: callers await the promise rather than reading the
     *  cache reactively. */
    private readonly remixQueries: Map<ProjectID, Promise<Project[]>> =
        new Map();

    /** The live project listeners, by what each one asks for: one per way of
     *  being a project's owner or added to it. Keyed so that one already
     *  running is left alone when the account is synced again. */
    private projectListeners: Map<string, Unsubscribe> = new Map();

    /** What the cloud holds for each project's card, as far as this session
     *  knows, so a save that changes nothing a card says writes no card. */
    private sentCards = new Map<string, SentCard>();

    /** Projects whose card is behind by an automatic preview alone. */
    private heldCards = new Set<string>();
    private cardTimer: ReturnType<typeof setTimeout> | undefined = undefined;

    /** The account whose cards were checked against its projects this session. */
    private reconciledAs: string | null = null;

    /** Whose listeners those are. */
    private listeningAs: string | null = null;

    /** Device rows already tracked as they now are. The cache re-emits every
     *  row when any is written, and every row was parsed again each time. */
    private readonly trackedRows = new Seen<SerializedProject>((row) => row.id);

    /** The set of project IDs each project listener currently matches, keyed by
     *  listener key (one per way of holding a project). Because no single listener
     *  sees the full set, the not-in-snapshot deletion sweep unions these. */
    private listenerProjectIDs: Map<string, Set<string>> = new Map();

    /** How many project listeners we expect to hear from. The deletion sweep
     *  waits until all have reported, so one that fires early can't delete
     *  projects another has yet to load. */
    private expectedProjectListeners = 0;

    /** Pending "Firestore is serving from cache" disconnect timer. Cleared if
     *  a fresh server snapshot arrives during the debounce window. */
    private fromCacheTimer: ReturnType<typeof setTimeout> | undefined =
        undefined;

    /** Debounce timer, used to clear pending requests. */
    private timer: NodeJS.Timeout | undefined = undefined;

    /** Save rounds, kept to one at a time. */
    private readonly rounds = oneAtATime(async () => {
        this.roundUnderway = true;
        try {
            await this.persistRound();
        } finally {
            this.roundUnderway = false;
        }
    });

    /** Whether a save round is running, and perhaps waiting on the cloud. */
    private roundUnderway = false;

    /** How many save rounds in a row have lost work to an unreachable backend,
     *  which is what {@link nextSaveRetryDelay} backs off on. Reset by any round
     *  that ends without one, so a connection that comes back is not still
     *  waiting out an old outage's interval. */
    private saveAttempts = 0;

    /** When the oldest save still waiting was asked for, so continuous typing
     *  cannot put a save off forever. Cleared when a round starts. */
    private saveRequestedAt: number | undefined = undefined;

    /** Each open project's live-editing snapshot as the cloud last confirmed
     *  it, to tell a close or a hidden tab that changed nothing from one that
     *  owes a save. */
    private confirmedSnapshots: Map<string, string> = new Map();

    /** Snapshot handlers that are still reading the projects they were sent. */
    private trackingSnapshots = 0;

    /** Sessions that were the last to leave a project, waiting for its save to
     *  be confirmed before deleting the update documents that save replaces. */
    private pendingLogCleanups: Map<string, YjsFirestoreProvider> = new Map();

    /** A list of listeners that are notified of a project change. */
    private listeners: Map<string, Set<(project: Project) => void>> = new Map();

    /** Active CRDT sessions, keyed by project ID. Stored in a
     *  {@link SvelteMap} so components reading via getProjectCRDT
     *  inside a $derived re-run when the entry is added — same
     *  reasoning as presenceTrackers below. Without this, anything
     *  that reads the CRDT reactively (e.g. RemoteCaretOverlay needs
     *  the Y.Text to decode peer carets) would cache `undefined` on
     *  the initial mount before activateCRDT runs. Disposed via
     *  {@link deactivateCRDT} when the project leaves the editor. */
    private projectCRDTs: SvelteMap<string, ProjectCRDT> = new SvelteMap();

    /** Active Firestore providers, one per CRDT session, that stream
     *  binary Yjs updates to and from `projects/{id}/updates`. Created
     *  alongside the CRDT in {@link activateCRDT}. */
    private crdtProviders: Map<string, YjsFirestoreProvider> = new Map();

    /** Projects whose {@link activateCRDT} arrived before their history did.
     *  Drained by {@link track} the moment the history is registered. */
    private pendingCRDTActivations: Set<string> = new Set();

    /** Active presence trackers, one per collaborative project. Exposes a
     *  reactive SvelteMap of remote peers' caret positions for the editor
     *  overlay to bind to.
     *
     *  Stored in a {@link SvelteMap} (not a plain Map!) because the
     *  RemoteCarets and RemoteCaretOverlay components read it from a
     *  $derived via getPresenceTracker. Svelte components mount and
     *  render *before* the parent's onMount runs, so RemoteCarets's
     *  first $derived evaluation happens before activateCRDT puts the
     *  tracker in this map. With a plain Map, that initial undefined
     *  read would be cached forever — RemoteCarets would never see
     *  the tracker get added and no chips would ever appear. SvelteMap
     *  fixes this: the .get() inside the $derived tracks the entry, so
     *  the later .set() inside activateCRDT triggers a re-derivation. */
    private presenceTrackers: SvelteMap<string, PresenceTracker> =
        new SvelteMap();

    /** Last-seen materialized code for each (projectID, sourceIndex), used
     *  to diff against the next save and emit precise Y.Text operations. */
    private lastCRDTCodes: Map<string, string[]> = new Map();

    /**
     * Per-tab session identifier. Persisted in `sessionStorage` (key
     * {@link SessionIDStorageKey}) so it is **stable across reloads of the
     * same tab** while remaining **isolated per tab** — exactly the
     * semantics `sessionStorage` provides. Distinct from
     * {@link Database.getWriterID} which is stored in localStorage and
     * therefore *shared* across tabs in the same browser.
     *
     * Used as:
     *   - the `writer` tag on CRDT update docs in
     *     YjsFirestoreProvider (so each tab can filter out its own
     *     writes from the realtime stream without filtering out
     *     other tabs of the same browser)
     *   - the `clientID` key on presence docs in PresenceTracker
     *     (so each tab gets its own presence doc and color, rather
     *     than two tabs overwriting one shared doc)
     *
     * Persisting across reloads is what prevents the *phantom
     * collaborator* on refresh: a reloaded tab reuses the same presence
     * doc key, so the new tracker self-filters it and overwrites its
     * stale `lastSeen` rather than seeing the orphaned old doc as a
     * second editor. Generating a fresh id each load would make every
     * refresh look like a departing-then-arriving peer for ~10s (until
     * the old doc ages out via the stale sweep).
     *
     * Known trade-off: browser "Duplicate Tab" copies `sessionStorage`,
     * so a duplicated tab inherits this id and the two tabs share one
     * presence doc (appearing as a single collaborator). That's a rare,
     * cosmetic degradation — far less disruptive than a phantom on every
     * refresh. Opening a fresh tab/window gets its own empty
     * `sessionStorage` and therefore its own id, so normal multi-tab
     * co-editing is unaffected.
     *
     * Stamps in ProjectsDatabase.edit() keep using the per-device
     * writer — that's about authorship identity, not session
     * deduplication, and two tabs as the same user really do share
     * the same authorship for stamping purposes.
     */
    private readonly sessionID: string = ProjectsDatabase.resolveSessionID();

    /** Generate a fresh session id using the best available randomness,
     *  falling back gracefully when `crypto` is unavailable. */
    private static newSessionID(): string {
        return typeof crypto !== 'undefined' &&
            typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : typeof crypto !== 'undefined' &&
                typeof crypto.getRandomValues === 'function'
              ? `s-${Array.from(crypto.getRandomValues(new Uint8Array(16)))
                    .map((byte) => byte.toString(16).padStart(2, '0'))
                    .join('')}-${Date.now().toString(36)}`
              : `s-${Date.now().toString(36)}`;
    }

    /** Read the per-tab session id from `sessionStorage`, creating and
     *  persisting one on first use. Falls back to a non-persisted id when
     *  `sessionStorage` is unavailable (SSR, disabled, or private-mode
     *  quota) — behavior there is no worse than a freshly generated id. */
    private static resolveSessionID(): string {
        if (typeof sessionStorage === 'undefined')
            return ProjectsDatabase.newSessionID();
        try {
            const existing = sessionStorage.getItem(SessionIDStorageKey);
            if (existing !== null) return existing;
            const fresh = ProjectsDatabase.newSessionID();
            sessionStorage.setItem(SessionIDStorageKey, fresh);
            return fresh;
        } catch {
            // sessionStorage present but read/write threw (private mode,
            // quota, or blocked) — degrade to a non-persisted id.
            return ProjectsDatabase.newSessionID();
        }
    }

    /** True once the initial local-IndexedDB hydration has produced its
     *  first batch of projects (or determined there are none). Reactive
     *  — the /projects page binds to it to show a loading indicator
     *  during the brief window between mount and first emission. */
    hydrated: boolean = $state(false);

    /** The in-flight or finished hydration, so start() is idempotent. */
    private starting: Promise<void> | undefined = undefined;

    constructor(database: Database) {
        this.database = database;
        this.localDB = database.localDB;
        this.listUser = database.getUser()?.uid ?? database.getDeviceUser();

        // An example loads in the viewer's chosen locales (#1310), so a cached
        // one is stale the moment those change. Evict just the example keys;
        // the other read-only projects are locale-independent. The same
        // re-subscription GalleryDatabase makes for gallery names.
        database.Locales.locales.subscribe(() => {
            for (const id of Array.from(this.readonlyProjects.keys()))
                if (id.startsWith(ExamplePrefix))
                    this.readonlyProjects.delete(id);
        });
    }

    /**
     * Read the local projects and begin tracking them. Called by
     * `Database.startProjectWork()` rather than from the constructor: every
     * cached project is deserialized into a `Project`, and each of those builds
     * a `Basis`, so doing it on import made every page — including ones with no
     * projects on them — pay for it before first paint.
     */
    start(): Promise<void> {
        // Resolves when projects are actually IN MEMORY, not merely when the
        // subscription is set up: hydrate() returns as soon as it has
        // subscribed, but the first emission — which deserializes the cached
        // projects — lands later. Callers ask for this because they want to
        // read projects, and returning early let a character rename iterate an
        // empty set and silently rewrite nothing.
        return (this.starting ??= this.hydrate().then(
            () => this.firstHydration,
        ));
    }

    /** Declared before the promise that sets it, and with no initializer.
     *  Field initializers run in order, so declared after it with
     *  `= undefined` this was reset the moment it was stored: the promise
     *  never resolved, `start()` never returned, and the handlers that save
     *  on tab close, which wait for it, were never installed. */
    private resolveFirstHydration: (() => void) | undefined;

    /** Resolves once the first hydration pass has put projects in memory. */
    private readonly firstHydration: Promise<void> = new Promise((resolve) => {
        this.resolveFirstHydration = resolve;
    });

    async hydrate() {
        // Local DB support?
        if (this.IndexedDBSupported) {
            this.editableProjects = await this.localDB.getAllProjects();

            // If we got an observable from the local DB, and it knows how to give us a value, sync whenever it changes.
            if (this.editableProjects && this.editableProjects.getValue) {
                // Sync every time projects changes locally. The first
                // emission flips `hydrated` true so the /projects page
                // can stop showing its loading indicator. Subsequent
                // emissions (cross-tab updates) leave the flag alone.
                let firstEmission = true;
                this.editableProjects.subscribe(
                    (projects) => {
                        void this.trackLocal(projects, firstEmission).finally(
                            () => {
                                if (firstEmission) {
                                    firstEmission = false;
                                    this.hydrated = true;
                                    this.resolveFirstHydration?.();
                                }
                            },
                        );
                    },
                    // The local database could not be read (a private window,
                    // a blocked upgrade). Nothing is coming, so stop waiting:
                    // left unresolved, this kept the whole projects database
                    // from starting, save-on-close handlers included.
                    () => {
                        this.hydrated = true;
                        this.resolveFirstHydration?.();
                    },
                );
            } else {
                // Observable didn't materialize — nothing to wait for.
                this.hydrated = true;
                this.resolveFirstHydration?.();
            }
        } else {
            // No IndexedDB at all (e.g. private-window mode in some
            // browsers). Nothing to hydrate; the page should show
            // whatever's in memory immediately.
            this.hydrated = true;
            this.resolveFirstHydration?.();
        }

        // We don't pull projects from the cloud. That's handled by syncUser() when the user changes.
    }

    async trackLocal(serialized: SerializedProject[], initial = false) {
        // Deserialize the rows that are new or different since the last read:
        // every row arrives each time any one is written, this device's own
        // writes included.
        const projects = await this.deserializeAll(
            this.trackedRows.changed(serialized),
        );

        // Drop tutorial rows saved under the old position-only id scheme. Tutorial step ids now
        // end in a hash of the step's program (`tutorial-6-6-3-a1f2`), so that a saved edit can
        // only ever load back into the program it was made from; the pre-hash rows
        // (`tutorial-6-6-3`) can never match a step again. Left alone they'd still be rehydrated
        // into memory on every page load, forever, growing the boot cost of anyone who did the
        // tutorial before. The pattern is exactly three numbers, so a current title-card id
        // (`tutorial-6-6`) and a current step id are both untouched.
        const orphaned = /^tutorial-\d+-\d+-\d+$/;
        for (const { project } of projects.filter(({ project }) =>
            orphaned.test(project.getID()),
        ))
            void this.deleteLocalProject(project.getID());

        // Projects whose last cloud write didn't confirm before the page
        // unloaded — replay them so the edit isn't stranded locally.
        const dirty = new Set(
            this.IndexedDBSupported
                ? await this.localDB.getDirty(Domain.Projects)
                : [],
        );

        // Don't persist back to the local database, since we just read them from disk.
        // If it's a tutorial project, mark it as local saves only.
        // fromCloud=false: this is our own IndexedDB cache rehydrating,
        // not a peer/backend writing — the cache may trail the in-memory
        // Y.Doc, so track() must skip foldRemoteCRDT for these.
        for (const { project, upgraded } of projects) {
            if (orphaned.test(project.getID())) continue;
            this.track(
                project,
                true,
                project.isLocalOnly()
                    ? PersistenceType.Local
                    : PersistenceType.Online,
                // Mark as unsaved when the on-disk shape was older than the
                // current schema (so persist() backfills the migrated doc) OR
                // when the durable dirty flag says its last cloud write never
                // confirmed (so the offline edit is re-pushed). saved = the
                // negation: only "saved" when neither applies.
                !upgraded && !dirty.has(project.getID()),
                false,
                { initial, dirty: dirty.has(project.getID()) },
            );
        }
    }

    /** Call the given function when the project with the given ID is edited locally or remotely. */
    listen(projectID: string, listener: (project: Project) => void) {
        const current = this.listeners.get(projectID);
        if (current) current.add(listener);
        else this.listeners.set(projectID, new Set([listener]));
    }

    /** Stop calling the given function when the project with the given ID is edited locally or remotely */
    ignore(projectID: string, listener: (project: Project) => void) {
        const current = this.listeners.get(projectID);
        if (current) current.delete(listener);
    }

    /**
     * Keep the copy of a project this account only reads current while it is
     * open, so a teacher watching a student's project sees each save. One
     * document, for as long as the caller holds it; returns how to stop.
     */
    follow(id: string): () => void {
        const fs = firestore;
        if (fs === undefined || id.startsWith(ExamplePrefix)) return () => {};
        return onSnapshot(
            doc(fs, ProjectsCollection, id),
            async (snapshot) => {
                // One of this account's own is kept current by its listeners.
                if (!snapshot.exists() || this.projectHistories.has(id)) return;
                const project = await this.parseProject(snapshot.data());
                if (project !== undefined && !this.projectHistories.has(id))
                    this.readonlyProjects.set(id, project);
            },
            // Losing the right to read it ends the listener; the page keeps
            // showing what it last had.
            () => undefined,
        );
    }

    /** Tear down all realtime project listeners and reset their bookkeeping.
     *  Safe to call when none are active. */
    private stopProjectsQuery() {
        for (const unsubscribe of this.projectListeners.values()) unsubscribe();
        this.projectListeners.clear();
        this.listeningAs = null;
        this.sentCards.clear();
        this.heldCards.clear();
        clearTimeout(this.cardTimer);
        this.cardTimer = undefined;
        this.reconciledAs = null;
        this.listenerProjectIDs.clear();
        this.expectedProjectListeners = 0;
        if (this.fromCacheTimer !== undefined) {
            clearTimeout(this.fromCacheTimer);
            this.fromCacheTimer = undefined;
        }
    }

    /** Stop listening to this user's realtime project query. Safe to call when no query is active. */
    unmount() {
        this.stopProjectsQuery();
    }

    async deserializeAll(
        serialized: unknown[],
    ): Promise<Array<{ project: Project; upgraded: boolean }>> {
        // Load all of the projects and their locale dependencies, pairing
        // each parsed Project with a flag indicating whether the raw
        // serialized data was at an older schema version. Callers use
        // the flag to mark the history as unsaved so persist() backfills
        // the upgraded schema on the next round — without an explicit
        // user edit. See `needsSchemaUpgrade` below for the rationale.
        const results = await Promise.all(
            serialized.map(async (raw) => {
                const upgraded = needsSchemaUpgrade(raw);
                const project = await this.parseProject(raw);
                return project !== undefined
                    ? { project, upgraded }
                    : undefined;
            }),
        );
        return results.filter(
            (r): r is { project: Project; upgraded: boolean } =>
                r !== undefined,
        );
    }

    async deserialize(
        project: SerializedProjectUnknownVersion,
    ): Promise<Project | undefined> {
        const deserialized = await Project.deserialize(
            this.database.Locales,
            project,
        );
        return deserialized === undefined
            ? undefined
            : this.withKits(deserialized);
    }

    /**
     * The same project with every kit it borrows fetched and parsed (#8).
     *
     * Awaited rather than filled in afterwards, because `Project.getShare` is synchronous:
     * analysis and evaluation both resolve borrows without being able to wait for
     * anything, so a kit has to be in hand before the Project is used. A project that
     * borrows nothing does no work here and pays nothing — and a kit version is cached
     * permanently, so even one that does pays only on its first load per device.
     */
    private async withKits(project: Project): Promise<Project> {
        if (kitsNeededBy(project).length === 0) return project;
        const kits = await this.database.loadKits();
        return project.withDependencies(await resolveKits(project, kits));
    }

    /** When the user changes, update the realtime query for projects. */
    syncUser(remove: boolean, previous: string | null = null) {
        // If we're supposed to remove local, do it before syncing the user.
        // Unsaved work is held for whoever was signed in before.
        if (remove) void this.deleteLocal(previous);

        const user = this.database.getUser();
        this.listUser = user?.uid ?? this.database.getDeviceUser();

        // If there's no firestore access, do nothing.
        if (firestore === undefined) return;

        // A different account, or none: nothing of the last one's stays.
        if (user === null || user.uid !== this.listeningAs)
            this.stopProjectsQuery();

        // If there's no more user, do nothing.
        if (user === null) return;
        this.listeningAs = user.uid;

        // Capture firestore so the narrowing survives into the listener closures.
        const fs = firestore;

        // Only projects this account owns or was added to are listened to. The
        // rest of a gallery is read as cards, by the page that lists them, and
        // as one document while one is open (`follow`): listening to all of
        // them sent every member of a class each classmate's code at each save.
        // `includeMetadataChanges: true` lets us observe Firestore's connection
        // state passively via snapshot.metadata.fromCache.
        const options = { includeMetadataChanges: true };

        // Base listeners: projects owned by or shared with the user — one per
        // way of being shared with, because Firestore permits exactly one
        // `array-contains` per query, including inside a disjunction. As a
        // single `or()` carrying three of them this was rejected outright with
        // "Only a single array-contains clause is allowed in a query", so the
        // user's own projects listener never delivered a snapshot. It went
        // unnoticed because projects still appear — from the Dexie cache and
        // from explicit reads — so what was lost was every *live* update, which
        // reads as flaky sync rather than as a broken query.
        //
        // The deletion sweep unions each listener's matched IDs by key (see
        // handleProjectsSnapshot), so any number of keys needs no other change.
        const wanted = new Map<string, QueryFieldFilterConstraint[]>();
        for (const { key, constraint } of BaseClauses)
            wanted.set(key, [constraint(user)]);
        // Stop the listeners nobody wants any more, start the ones that are
        // missing, and leave the rest running with what they already hold.
        for (const [key, unsubscribe] of [...this.projectListeners])
            if (!wanted.has(key)) {
                unsubscribe();
                this.projectListeners.delete(key);
                this.listenerProjectIDs.delete(key);
            }
        this.expectedProjectListeners = wanted.size;
        // Report sync status for the save-status dialog, but only when a
        // listener is starting: one left running has no snapshot coming to
        // say it is synced, and the status would spin for good.
        if ([...wanted.keys()].some((key) => !this.projectListeners.has(key)))
            this.database.markSyncing(Domain.Projects);
        for (const [key, constraints] of wanted) {
            if (this.projectListeners.has(key)) continue;
            this.projectListeners.set(
                key,
                this.database.listen((ended) =>
                    onSnapshot(
                        query(
                            collection(fs, ProjectsCollection),
                            ...constraints,
                        ),
                        options,
                        (snapshot) =>
                            this.handleProjectsSnapshot(key, user, snapshot),
                        // A permission or index error is terminal for the listener
                        // but is NOT a disconnection: with several
                        // listeners, one denied alternating with healthy ones
                        // (which mark Firebase reachable) made the connection
                        // banner and save status flap. Forgotten, so that the next
                        // sync of the account starts it again, unless it is one
                        // that will be started again by itself.
                        (error: unknown) => {
                            if (!ended(error))
                                this.projectListeners.delete(key);
                            this.database.reportListenerError(
                                Domain.Projects,
                                error,
                                (l) =>
                                    l.ui.project.save.projectsNotLoadingOnline,
                            );
                        },
                    ),
                ),
            );
        }

        // If we have a user, save the current database to the cloud, in case there
        // were any local edits.
        this.saveSoon();
    }

    /** Shared handler for every project listener set up by `syncUser` (one per way
     *  of holding a project). `key` identifies the
     *  listener so the deletion sweep can union each listener's matched IDs. */
    private async handleProjectsSnapshot(
        key: string,
        user: User,
        snapshot: QuerySnapshot<DocumentData>,
    ) {
        // Passive Firebase reachability detection. Server-fresh data is the
        // definitive "connected" signal. Cache fallback is only a disconnect
        // signal when there are NO pending local writes — Firestore's latency
        // compensation briefly serves cache during any setDoc(), which would
        // otherwise flash the banner. Even then, debounce 2s so transient sync
        // gaps don't trigger it.
        if (!snapshot.metadata.fromCache) {
            if (this.fromCacheTimer !== undefined) {
                clearTimeout(this.fromCacheTimer);
                this.fromCacheTimer = undefined;
            }
            this.database.markFirebaseReachable();
        } else if (
            !snapshot.metadata.hasPendingWrites &&
            this.fromCacheTimer === undefined
        ) {
            this.fromCacheTimer = setTimeout(() => {
                this.database.markFirebaseDisconnected();
                this.fromCacheTimer = undefined;
            }, 2000);
        }

        // A snapshot arrived → projects are synced. Report the tracked count.
        this.database.markSynced(Domain.Projects, this.projectHistories.size);

        // Record the full set this listener currently matches, for the
        // cross-listener deletion sweep below.
        const seen = new Set<string>();
        // By document name, which is the project's id: reading each one's
        // data just to learn its id materialized every project on every delivery.
        snapshot.forEach((doc) => seen.add(doc.id));
        this.listenerProjectIDs.set(key, seen);

        // A snapshot with no changes is not skipped: the last listener to
        // report is usually an empty one, and returning here left the sweep
        // and the check of cards below unrun until some project changed.

        // Only the projects this snapshot added or changed. The snapshot holds
        // every project the listener matches, and parsing all of them on each
        // delivery meant one student's save had every classmate and the
        // teacher parse the whole gallery.
        const serialized: unknown[] = arrivals(snapshot).map((doc) =>
            doc.data(),
        );

        // Deserialize and track them. A project is editable if the user owns it
        // or collaborates on it. A gallery's curator reads it: a teacher's
        // device holding thirty students' projects as its own to save is how a
        // project it had only opened was written back over newer work.
        // Counted while its projects are being read: another listener's
        // empty snapshot finishes first, and the sweep and card check below
        // must not run on what this one has yet to track.
        this.trackingSnapshots++;
        try {
            for (const { project, upgraded } of await this.deserializeAll(
                serialized,
            )) {
                const editable = project.hasContributor(user.uid);

                // If the Firestore doc was at an older schema version, mark the
                // history as unsaved so persist() backfills the upgraded shape on
                // the next saveSoon tick. Only contributors (owner/collaborators)
                // backfill — a curator's browser tracking a whole gallery would
                // otherwise enqueue rewrites of every student's older-schema doc
                // on every snapshot round (a mass-write storm at teacher scale);
                // each student's own client backfills their doc on next open, and
                // upgrade-on-read serves everyone meanwhile.
                const contributor = project.hasContributor(user.uid);
                const history = this.track(
                    project,
                    editable,
                    PersistenceType.Online,
                    contributor ? !upgraded : true,
                );
                if (contributor && upgraded) {
                    // track() may have merged into a pre-existing history whose
                    // `saved=true` wasn't touched by the `saved` arg above (that
                    // only seeds the new-history path). Force the bit so persist()
                    // rewrites the doc at the latest schema.
                    history?.markUnsaved();
                    this.saveSoon();
                }

                // Tell whoever follows this project what it is now. Only a local
                // edit used to, so a chat never learned its project had left a
                // gallery or lost a collaborator on another device.
                const arrived = history?.getCurrent() ?? project;
                this.listeners
                    .get(project.getID())
                    ?.forEach((listener) => listener(arrived));
            }
        } finally {
            this.trackingSnapshots--;
        }

        // Cross-listener cleanup: a locally-known, cloud-persisted project that
        // NO listener still matches has been removed server-side. Only sweep
        // against server-fresh data, and only once every listener has reported —
        // otherwise one that fires early would delete projects another has yet
        // to load.
        if (
            !snapshot.metadata.fromCache &&
            this.trackingSnapshots === 0 &&
            this.listenerProjectIDs.size === this.expectedProjectListeners
        ) {
            const union = new Set<string>();
            for (const ids of this.listenerProjectIDs.values())
                for (const id of ids) union.add(id);

            // Every listener has now heard from the server, so what this
            // device holds is what the account's cards should say.
            void this.reconcileCards();

            // Absence from every listener is only evidence of a server-side
            // delete when the local copy holds nothing the cloud doesn't — see
            // isSweepable. Deleting an unsaved or open project would discard
            // the only copy of its edits.
            for (const [projectID, history] of this.projectHistories.entries())
                if (
                    isSweepable({
                        persisted: history.getCurrent().isPersisted(),
                        matched: union.has(projectID),
                        unsaved: history.isUnsaved(),
                        editing: this.projectCRDTs.has(projectID),
                    })
                )
                    await this.deleteLocalProject(projectID);
        }
    }

    /**
     * Remix a project into a new project owned by the current user, recording
     * the source project so the remix can credit and link back to it.
     */
    remix(project: Project): Project {
        const name = withoutLoneLanguage(project.getName());
        const nameExists = this.allEditableProjects.some(
            (p) => withoutLoneLanguage(p.getName()) === name,
        );
        const remixed = project.remix(this.database.getUserID()).withName(
            nameExists
                ? // Inside each translation when multilingual, so the name
                  // stays parseable rather than rendering as raw source.
                  withNameSuffix(name, REMIX_SYMBOL)
                : name,
        );
        this.track(remixed, true, PersistenceType.Online, false);
        return remixed;
    }

    /**
     * Given a project, track it in memory. If we already track it, update it if it's more recently edited than this project.
     *
     * @param project The project to cache and track
     * @param editable Whether the project should be editable or read only
     * @param persist Whether this change should be persisted to the local and cloud databases
     * @param saved Whether the project is already known to be persisted in its final destination
     * @param fromCloud True iff this call is reacting to the Firestore
     *   listener delivering a doc — i.e. the project *did* come from a
     *   different replica, so falling back to its sources when its CRDT
     *   snapshot is missing or stale makes sense. False when called from
     *   the local IndexedDB liveQuery (where the project is just our own
     *   yesterday-self and treating it as authoritative could clobber
     *   the in-memory Y.Doc that already has fresher edits).
     * */
    track(
        project: Project,
        editable: boolean,
        persist: PersistenceType,
        saved: boolean,
        fromCloud: boolean = true,
        /** For a row read from this device: whether it is the read a page
         *  load starts with, and whether its last cloud save went unconfirmed. */
        device: { initial: boolean; dirty: boolean } = {
            initial: false,
            dirty: false,
        },
    ): ProjectHistory | undefined {
        if (editable) {
            // If we're not tracking this yet, create a history and store the version given.
            let history = this.projectHistories.get(project.getID());
            if (history === undefined) {
                // If the project has no owner, and there's a user, make this user the owner.
                const userID = this.database.getUserID();
                if (project.getOwner() === null && userID !== null)
                    project = project.withOwner(userID);

                // Make a new history and remember it, then save soon.
                // A row whose save was never confirmed holds code the cloud
                // has not seen; a row that is only at an older schema does not.
                history = new ProjectHistory(
                    project,
                    persist,
                    saved,
                    Locales,
                    fromCloud
                        ? // A project the cloud has never held was made here.
                          project.isPersisted()
                            ? 'saved'
                            : 'typed'
                        : device.dirty
                          ? 'adopted'
                          : 'saved',
                );
                this.projectHistories.set(project.getID(), history);

                // A view already asked to go live on this project before its
                // history existed. Run that request now, after this call
                // finishes reconciling, so activation sees the merged project
                // rather than the one we just constructed.
                if (this.pendingCRDTActivations.has(project.getID())) {
                    const pendingID = project.getID();
                    queueMicrotask(() => {
                        if (this.pendingCRDTActivations.has(pendingID))
                            this.activateCRDT(pendingID);
                    });
                }

                // Request a save.
                this.saveSoon();
            }
            // We already have this project in memory. Reconcile the
            // incoming version with what we have using the per-field
            // Lamport merge defined in Project.mergeWith. This is what
            // replaced the old "newer timestamp wins, overwrite the
            // rest" rule that produced bug #135: concurrent edits to
            // *different* fields now both survive (no more clobbered
            // renames on reconnect), and concurrent edits to the *same*
            // field converge deterministically across all replicas via
            // the Lamport counter + writer-ID tiebreak.
            //
            // When two replicas have just upgraded from v6 → v7 and
            // neither has touched a given field under v7 yet, the
            // stamps are NeverWritten on both sides. In that window
            // mergeWith falls back to the legacy timestamp comparison
            // so we don't lose pre-migration edits.
            else {
                const current = history.getCurrent();
                // Capture before mergeWith advances `current`'s timestamp to
                // max(local, remote) — foldRemoteCRDT needs the *pre-merge*
                // local timestamp to tell apart a fresh non-CRDT writer
                // (remote ≥ local: apply remote text) from a stale echo of
                // an earlier save while we have newer unpublished local
                // typing (remote < local: skip case (b), which would
                // otherwise roll back the Y.Doc to the snapshot's older
                // code).
                const localTimestampBeforeMerge = current.getTimestamp();
                let merged = current.mergeWith(project, fromCloud);

                // mergeWith keeps our sources, because for an open project
                // the live session merges code. For one that is not open, one
                // copy's code has to replace the other's, and reconcileSources
                // decides which: a newer copy replaces ours only when ours has
                // nothing the cloud lacks. It used to be "later timestamp
                // wins", which let another device that had merely opened the
                // project replace edits made here offline.
                const open = this.projectCRDTs.has(project.getID());
                const decision = reconcileSources({
                    from: fromCloud ? 'cloud' : 'device',
                    initial: device.initial,
                    dirty: device.dirty,
                    open,
                    code: history.getCodeState(),
                    age:
                        project.getTimestamp() > current.getTimestamp()
                            ? 'newer'
                            : project.getTimestamp() < current.getTimestamp()
                              ? 'older'
                              : 'same',
                    same: sameCode(project, current),
                });
                if (decision.sources === 'arriving')
                    merged = merged.withSourcesFrom(project);
                // The code that lost may be about to exist nowhere else.
                if (decision.checkpoint) {
                    const lost =
                        decision.sources === 'arriving' ? current : project;
                    merged = merged.withCheckpoint({
                        time: lost.getTimestamp(),
                        sources: lost.getSerializedSources(),
                    });
                }

                // Edit if anything changed, or if the arriving copy raised
                // our timestamp: Project.equals compares only id, name and
                // sources, and a merged project saved with the older
                // timestamp would look older than the document it merged. It
                // says nothing of the other fields either, so a removal from a
                // gallery that was no later than our copy was dropped here,
                // and our next save put the gallery back or was refused.
                if (
                    decision.checkpoint ||
                    !merged.equals(current) ||
                    !merged.sameMetadataAs(current) ||
                    merged.getTimestamp() > current.getTimestamp()
                ) {
                    const wasSaved = !history.isUnsaved();
                    // A live session has to be given the code it now holds.
                    if (open && decision.sources === 'arriving')
                        this.applyCRDTDiff(merged);
                    // What we send has to read as later than the copy it
                    // was merged with, or devices holding that copy keep it.
                    // Later by the timestamps themselves, not by this device's
                    // clock, which may be behind the one that wrote the other.
                    if (decision.push)
                        merged = merged.withTimeAfter(merged.getTimestamp());
                    history.edit(merged, true);
                    if (decision.push) {
                        if (history.getCodeState() === 'saved')
                            history.markCode('adopted');
                        this.saveSoon();
                    }
                    // We held nothing the cloud lacked and now hold exactly
                    // what it sent, so there is nothing to send back. Marking
                    // this unsaved made every device that could edit a project
                    // rewrite the whole document after anyone else saved it,
                    // and a rewrite that lands late replaces newer work.
                    else if (
                        wasSaved &&
                        (fromCloud
                            ? merged.sameMetadataAs(project) &&
                              sameCode(merged, project)
                            : decision.sources === 'arriving')
                    ) {
                        history.markSaved();
                        if (fromCloud) this.cacheLocally(history);
                    }
                }
                // If live coediting is active for this project, also
                // fold the incoming remote CRDT snapshot into our
                // local Y.Doc. Yjs's binary update format is
                // commutative and idempotent — applying the remote
                // bytes converges the two replicas to the same source
                // text without coordination, even if the remote has
                // edits we don't yet know about and vice versa.
                //
                // Skipped on the local-cache rehydration path: an
                // IndexedDB livequery firing with our own pre-edit
                // snapshot would otherwise look like a "remote with
                // older sources and no CRDT" and trigger foldRemote's
                // source-text fallback, clobbering the Y.Doc that
                // already has fresher content.
                if (fromCloud)
                    this.foldRemoteCRDT(project, localTimestampBeforeMerge);
            }

            // Activate or tear down the CRDT session based on whether the
            // Note: we do NOT activate the CRDT session here. The data-
            // layer merge for metadata (per-field stamps + timestamp
            // fallback) is already done by mergeWith above, which is
            // enough for projects the user isn't currently editing.
            // Spinning up a Y.Doc, Firestore listeners, and a presence
            // heartbeat for every one of a user's 50 projects would
            // burn bandwidth and quota for projects they aren't even
            // looking at. CRDT activation is driven by ProjectView's
            // mount/unmount instead — see {@link activateCRDT}.

            // Return the history
            return history;
        } else {
            if (fromCloud) this.demote(project);
            this.readonlyProjects.set(project.getID(), project);
        }
    }

    /**
     * Stop treating a project as this account's to save, when the cloud says
     * it is someone else's and this account does not contribute to it.
     *
     * A curator's device used to keep every project in their galleries as an
     * editable copy, and those copies are still in its storage. Left there,
     * each is read back as editable on every page load and offered to the next
     * save, which the rules now refuse. A copy holding code the cloud never
     * confirmed is left alone: that is work, and its failed save says so.
     */
    private demote(project: Project) {
        const id = project.getID();
        const history = this.projectHistories.get(id);
        const userID = this.database.getUserID();
        if (
            history === undefined ||
            userID === null ||
            project.getOwner() === null ||
            project.hasContributor(userID) ||
            history.getCodeState() !== 'saved'
        )
            return;
        this.projectHistories.delete(id);
        this.stopSession(id);
        if (this.IndexedDBSupported) {
            void this.localDB.deleteProject(id).catch(() => undefined);
            void this.localDB
                .markClean(Domain.Projects, id)
                .catch(() => undefined);
        }
    }

    /** Tear down a project's live-editing session without saving from it. */
    private stopSession(id: string) {
        const provider = this.crdtProviders.get(id);
        if (provider !== undefined) {
            void provider.stop();
            this.crdtProviders.delete(id);
        }
        const tracker = this.presenceTrackers.get(id);
        if (tracker !== undefined) {
            void tracker.stop();
            this.presenceTrackers.delete(id);
        }
        const crdt = this.projectCRDTs.get(id);
        if (crdt !== undefined) {
            crdt.destroy();
            this.projectCRDTs.delete(id);
            this.lastCRDTCodes.delete(id);
        }
    }

    /**
     * Light up the live-coediting machinery for this project.
     * Idempotent — a second call with the session already up is a
     * no-op. Called by ProjectView on mount, paired with
     * {@link deactivateCRDT} on unmount. Not called from {@link track}
     * because spinning up a Y.Doc + two Firestore listeners + a
     * heartbeat for *every* project a user has access to (often dozens)
     * is wasted bandwidth and quota; the merge for unviewed projects
     * is handled by per-field stamps alone via {@link mergeWith}.
     *
     * # Activation has three pieces
     *
     * 1. **ProjectCRDT** — wraps a Yjs Y.Doc holding one Y.Text per
     *    source. This is where local typing and remote updates meet
     *    and converge. Seeded from the project's last saved `crdt`
     *    snapshot if one exists; otherwise from the current plain-
     *    string source codes.
     * 2. **YjsFirestoreProvider** — the transport. Streams binary Yjs
     *    updates from the local Y.Doc to `projects/{id}/updates`
     *    (where peers pick them up via onSnapshot) and applies their
     *    updates to our local Y.Doc.
     * 3. **PresenceTracker** — broadcasts and subscribes to caret
     *    positions in a separate `projects/{id}/presence/{clientID}`
     *    subcollection. It also owns the live concurrent-editor cap:
     *    when our local user is waiting for a slot, the tracker calls
     *    `provider.setPaused(true)` so their local edits don't escape
     *    into the shared document until a slot opens.
     *
     * # What a session writes, and when
     *
     * Opening a project costs listeners, not writes. Updates and caret
     * moves are published only while another editor is present, and the
     * first to arrive is sent the whole document once if anything was
     * typed alone. Alone, an editor's work leaves the device by saving the
     * project, which already carries the merged document.
     *
     * # Why we activate for every viewed project, even solo ones
     *
     * Wordplay's #135 bug is the offline-rename + online-code-edit
     * scenario. It bites *single users* on two devices just as hard
     * as it bites multi-user collaboration: device A renames offline,
     * device B types code online, A reconnects, and one of the edits
     * gets clobbered. Per-field stamps cover the metadata side of that
     * (name), but the code side needs the CRDT — character-level
     * convergence that doesn't lose either device's keystrokes.
     *
     * What's *not* universal is the UI: presence chips and remote
     * carets only appear when there are actual remote peers in the
     * tracker's map (see RemoteCarets.svelte and
     * RemoteCaretOverlay.svelte). A solo user editing alone sees no
     * collaborative chrome — they just get the corrupt-merge fix for
     * free.
     */
    activateCRDT(projectID: string): void {
        if (this.projectCRDTs.has(projectID)) return;
        const project = this.projectHistories.get(projectID)?.getCurrent();
        // ProjectView asks to activate exactly once, on mount, and it can
        // mount before the project's history exists — the view renders from
        // the route's own copy while the doc is still on its way. Dropping the
        // request there meant the session never got a CRDT provider or a
        // presence tracker at all: the creator sees the project and edits it,
        // and nothing they type reaches anyone, with no error to say so. Hold
        // the request instead and let track() run it when the history lands.
        if (project === undefined) {
            this.pendingCRDTActivations.add(projectID);
            return;
        }
        this.pendingCRDTActivations.delete(projectID);

        const sources = project.getSources();
        const codes = sources.map((s) => s.code.toString());
        const snapshot = project.getCRDTSnapshot();
        const crdt =
            snapshot !== null
                ? ProjectCRDT.fromSnapshot(snapshot)
                : ProjectCRDT.fromSources(codes);
        this.projectCRDTs.set(projectID, crdt);
        // What the cloud holds, when this copy came from it unchanged.
        if (
            snapshot !== null &&
            this.projectHistories.get(projectID)?.isUnsaved() === false
        )
            this.confirmedSnapshots.set(projectID, snapshot);
        else this.confirmedSnapshots.delete(projectID);

        // Defensive: derive lastCRDTCodes from the CRDT's actual
        // content, NOT from project.sources[].code. Under well-behaved
        // persistence the two are identical — persist() writes both
        // from in-memory state that the bridge keeps in sync — but a
        // partially-failed save or any future code path that updates
        // one without the other would leave them disagreeing on
        // reload. If we anchored the diff baseline to source.code in
        // that case, the next local edit's applyCRDTDiff would compute
        // a delta against stale source.code and apply it to a Y.Text
        // that doesn't match, corrupting the document for everyone.
        //
        // Reading from the CRDT instead means applyCRDTDiff always
        // computes against what the Y.Text actually contains. The
        // user's edit may then produce a larger-than-strictly-necessary
        // delta (rewriting the divergent characters), but the result
        // is well-formed — the Y.Text ends at the user's intended
        // edited content, and peers converge cleanly. Bigger delta is
        // a much better failure mode than malformed text.
        //
        // We check `getKnownSourceIndices` rather than calling
        // `crdt.getCode(i)` blindly: getCode lazily creates an empty
        // Y.Text for any index it doesn't know about, which would
        // pollute the Y.Doc with placeholder texts for sources nobody
        // has edited yet.
        const known = new Set(crdt.getKnownSourceIndices());
        this.lastCRDTCodes.set(
            projectID,
            sources.map((_, i) => (known.has(i) ? crdt.getCode(i) : '')),
        );

        // Bridge Y.Doc → Project: when a remote peer's update arrives,
        // the provider applies it to the Y.Text inside this CRDT and
        // the Y.Doc fires `updateV2`. Without this listener the
        // Y.Text would silently advance while the editor kept
        // rendering the stale Source.code from the in-memory Project
        // — which is exactly the "edits don't propagate" symptom.
        //
        // We act only on origin='remote' updates so we don't echo our
        // own local edits (those are already in the Source the user
        // is typing in, and applyCRDTDiff put them in the Y.Text).
        crdt.onChange((sourceIndex, readCode, origin) => {
            if (origin !== 'remote') return;
            const history = this.projectHistories.get(projectID);
            if (history === undefined) return;
            const current = history.getCurrent();
            const sourcesNow = current.getSources();
            const source = sourcesNow[sourceIndex];
            if (source === undefined) return;
            // Materialize only now: every bail above is reached on every local
            // keystroke, for every source in the project.
            const code = readCode();
            if (source.code.toString() === code) return;

            // Build a new Source with the merged code, keeping the
            // existing names. Replace it in the project.
            const replaced = new Source(source.names, code);
            const merged = current.withSource(source, replaced);

            // Keep lastCRDTCodes in sync so the next *local* edit's
            // applyCRDTDiff diffs against the post-merge baseline
            // instead of re-applying a delete of the remote bytes.
            const tracked = this.lastCRDTCodes.get(projectID) ?? [];
            tracked[sourceIndex] = code;
            this.lastCRDTCodes.set(projectID, tracked);

            // Push the merged project into history *without* going
            // through ProjectsDatabase.edit, because edit would
            // re-bump stamps and re-call applyCRDTDiff (which would
            // see no diff and no-op, but it's clearer to skip the
            // whole pipeline for a CRDT-driven update). history.edit
            // updates the in-memory project; the parent route's
            // reactive derivation sees it and re-renders ProjectView
            // with the new source content.
            history.edit(merged, false, false);
        });
        // Stream realtime updates to/from Firestore. Skipped in
        // environments without firestore (SSR, tests with no firebase
        // emulator) — the CRDT still works locally.
        //
        // Both subsystems below take {@link sessionID} (per-tab), not
        // the per-device writer from Database.getWriterID. Two tabs in
        // the same browser share localStorage and therefore share the
        // per-device writer — if we used it here, the CRDT provider
        // would filter out the other tab's updates as its own, and the
        // presence tracker would write to a single shared presence doc
        // that both tabs treat as self. Per-tab IDs fix both.
        if (
            firestore !== undefined &&
            this.projectHistories.get(projectID)?.getPersisted() ===
                PersistenceType.Online
        ) {
            // Only owners and collaborators are allowed to write to the
            // `/updates` subcollection (see firestore.rules). For
            // viewers, commenters, or any session that doesn't pass
            // hasContributor — including the brief window where auth
            // hasn't hydrated and getUser() is still null — we activate
            // the provider in *read-only* mode: it subscribes to peers'
            // updates so the editor reflects live changes, but it never
            // tries to publish. Without this, every local Y.Doc tick
            // (caret moves don't fire Y.Doc updates, but any path that
            // does — paste, programmatic source rewrites in shared
            // helpers, eventual auth lag) would have addDoc rejected
            // by the rule and log a permission-denied error.
            const writable = () => {
                const current = this.projectHistories
                    .get(projectID)
                    ?.getCurrent();
                return current !== undefined && this.isEditable(current);
            };
            const provider = new YjsFirestoreProvider(
                firestore,
                projectID,
                crdt,
                this.sessionID,
                writable,
                async () => {
                    // Force-refresh the Firebase Auth ID token so a
                    // stale-token permission-denied has a chance to
                    // recover before the provider gives up.
                    const auth = await ensureAuth();
                    if (auth?.currentUser) {
                        await auth.currentUser.getIdToken(true);
                    }
                },
                // A dropped live-sync stream from a connectivity error should
                // flip the shared offline/save-status indicator, not fail
                // silently.
                (error) => {
                    if (this.database.isConnectivityError(error))
                        this.database.markFirebaseFailed();
                },
                // Publishing became terminally write-forbidden (rules denied
                // it this session) — surface a save failure so the user learns
                // their live edits have stopped reaching collaborators.
                () =>
                    this.database.setSaveFailures([
                        {
                            projectId: projectID,
                            projectName:
                                this.getHistory(projectID)
                                    ?.getCurrent()
                                    .getName() ?? projectID,
                            // The provider only reports this after its own
                            // token-refresh retry was refused too, so the
                            // usual "still safe on this device" is not what
                            // happened: live edits have stopped reaching the
                            // cloud entirely.
                            reason: SaveFailureReason.CloudWriteRefused,
                            detail: 'permission-denied',
                        },
                    ]),
            );
            this.crdtProviders.set(projectID, provider);

            // Spin up presence alongside the CRDT. The tracker
            // publishes our own caret/source and surfaces a reactive
            // map of remote peers for the editor's RemoteCarets
            // overlay to bind to. The tracker also owns the live
            // concurrent-editor cap: when our local user is waiting
            // for a slot, we pause the CRDT publisher so their local
            // edits don't escape.
            const tracker = new PresenceTracker(
                firestore,
                projectID,
                this.sessionID,
                // Pass a getter, not a snapshot. Firebase Auth's
                // IndexedDB hydration can land microseconds after
                // ProjectView mounts; capturing userID once here
                // would silently leave the tracker unable to publish
                // for the rest of the session.
                // Nobody for a project this account only reads: appearing
                // present would take one of its editors' slots.
                () => {
                    const userID = this.database.getUserID();
                    const current = this.projectHistories
                        .get(projectID)
                        ?.getCurrent();
                    return userID !== null &&
                        current !== undefined &&
                        (current.getOwner() === null ||
                            current.hasContributor(userID))
                        ? userID
                        : null;
                },
            );
            tracker.onCapChange = (atCap) => provider.setPaused(atCap);
            // Edits go to the update log only while someone else is here to
            // read them; alone, the save is what carries them. When someone
            // arrives, a save already waiting goes now, since it holds what
            // they have not seen.
            tracker.onAudienceChange = (present) => {
                provider.setAudience(present);
                if (present && this.saveRequestedAt !== undefined)
                    this.saveLater(0);
            };
            this.presenceTrackers.set(projectID, tracker);
        }
    }

    /**
     * Tear down the live-coediting machinery for this project. Called
     * by ProjectView on unmount, paired with {@link activateCRDT}.
     * Idempotent — calling on a project with no active session is a
     * no-op. After this returns the project remains tracked (its
     * metadata still merges on remote updates via {@link mergeWith}),
     * but no Y.Doc, Firestore listeners, or presence heartbeat run
     * until the next activate.
     *
     * # The data-loss path this guards against
     *
     * Local typing applies edits to the in-memory Y.Doc immediately,
     * but two layers of debouncing sit between that and durable
     * Firestore storage:
     *   - The realtime subcollection update (a second's gathering inside
     *     YjsFirestoreProvider, and only while another editor is present).
     *   - The project-doc snapshot (~1s debounce inside saveSoon —
     *     reloaders see edits this fast).
     *
     * If we naively destroyed the Y.Doc on unmount, a user who
     * navigated within those windows would lose edits that lived
     * only in the Y.Doc's memory. So before tearing down we:
     *
     *   1. **Synchronously** capture the Y.Doc's encoded state into
     *      the in-memory project's `crdt` field via history.edit. Two
     *      reasons for sync: (a) a rapid re-activate that fires before
     *      the await resolves will re-read the same project and
     *      seed its new Y.Doc from this fresh snapshot; (b) it marks
     *      the history as unsaved so the saveSoon kicked off below
     *      will actually write it.
     *   2. Remove from the activation maps, also synchronously, so a
     *      rapid re-activate creates fresh instances instead of
     *      grabbing torn-down ones.
     *   3. **Await** provider.stop() — flushes any queued realtime
     *      updates so connected peers see the edits via the
     *      subcollection instead of having to wait for our next
     *      snapshot to propagate through their project-doc listener.
     *   4. **Await** tracker.stop() — removes our presence doc.
     *   5. Schedule a soon-save (saveSoon) so the snapshot landed in
     *      step 1 reaches Firestore. The user navigating within the
     *      saveSoon window stays covered by the in-memory snapshot
     *      until the next save fires.
     *
     * Tab close before saveSoon fires is a pre-existing failure mode
     * that affects any unsaved project edits, not something specific
     * to CRDT — a beforeunload handler would be the fix.
     */
    /**
     * Install best-effort save-on-unload handlers so that local edits
     * survive the user closing the tab or backgrounding the app.
     *
     * # Why we need this
     *
     * Edits land in the in-memory ProjectHistory immediately, but two
     * debounce windows sit between the keystroke and Firestore:
     *
     *   - `saveSoon` debounces persist() by ~1s after the last edit.
     *   - Local CRDT edits live in the in-memory Y.Doc until the next
     *     persist() pulls them into the project doc's `crdt` snapshot
     *     via withCRDTSnapshot().
     *
     * If the user closes the tab inside either window the edits exist
     * only in the now-dead JavaScript heap. {@link deactivateCRDT}
     * covers the SPA-navigation case (ProjectView unmount), but it
     * doesn't fire on tab close — the user's component lifecycle is
     * cut short by the browser. That's what this handler is for.
     *
     * # What we do
     *
     * On `visibilitychange → hidden` and on `pagehide` (the two
     * events that fire reliably across desktop and mobile when the
     * page is going away), we:
     *
     *   1. Synchronously fold every active CRDT's current state into
     *      the in-memory project's `crdt` snapshot via history.edit.
     *      This marks the history as unsaved so step 2 picks it up.
     *   2. Fire persist() without awaiting. The Firestore SDK uses
     *      fetch keepalive under the hood, which the browser will
     *      try to flush even after the tab closes (no guarantee, but
     *      it's the best we can do without a beacon endpoint).
     *
     * # Limitations
     *
     * Tab kill on mobile, abrupt process termination, and `navigator
     * .sendBeacon`-less Firestore mean we can't guarantee delivery.
     * The visibility/pagehide pair plus fetch keepalive covers the
     * common cases — closing a desktop tab, switching apps on
     * mobile, hitting Back. Returns a cleanup that unregisters the
     * listeners; the root +layout.svelte's onMount calls this and
     * the returned cleanup runs on app unmount.
     */
    installSaveOnUnloadListeners(): () => void {
        if (typeof window === 'undefined') return () => undefined;

        const flush = (): void => {
            // Capture each active CRDT's Y.Doc state into the in-memory
            // project so the persist below picks it up via the
            // existing withCRDTSnapshot path. history.edit also marks
            // the history unsaved, which is what persist() filters on.
            for (const [id, crdt] of this.projectCRDTs) {
                try {
                    this.captureSnapshot(id, crdt);
                } catch (err) {
                    console.error(
                        'save-on-unload: snapshot capture failed',
                        err,
                    );
                }
            }
            // A card held back for its preview goes now, with the save below
            // or on its own.
            this.flushHeldCards();
            // Fire-and-forget. We can't await — the page is going away.
            // Firestore's transport uses fetch keepalive, which the
            // browser will best-effort flush after unload.
            void this.persist();
        };

        const handleVisibility = (): void => {
            if (document.visibilityState === 'hidden') flush();
        };

        // Leaving ends any save to this device still underway, so a page brought
        // back by the Back button makes it again.
        const handleReturn = (event: PageTransitionEvent): void => {
            if (event.persisted) void this.persist();
        };

        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('pagehide', flush);
        window.addEventListener('pageshow', handleReturn);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('pagehide', flush);
            window.removeEventListener('pageshow', handleReturn);
        };
    }

    async deactivateCRDT(projectID: string): Promise<void> {
        // A view that never went live can still be left; drop its held
        // request so a later-arriving history doesn't activate a project
        // nobody is looking at.
        this.pendingCRDTActivations.delete(projectID);
        const crdt = this.projectCRDTs.get(projectID);
        const provider = this.crdtProviders.get(projectID);
        const tracker = this.presenceTrackers.get(projectID);

        // Step 1: synchronously hand the final snapshot to the
        // in-memory project so subsequent reads (and re-activates)
        // see it.
        const captured =
            crdt !== undefined && this.captureSnapshot(projectID, crdt);

        // The last editor to leave deletes the update documents it saw: its
        // copy holds them all, so once that copy is saved nothing needs them,
        // and left behind they are read in full by everyone who opens the
        // project. Only a contributor may, and only with nobody else here.
        const leaving = this.projectHistories.get(projectID)?.getCurrent();
        const lastOut =
            provider !== undefined &&
            provider.hasSeen() &&
            (tracker === undefined || tracker.peers.size === 0) &&
            leaving !== undefined &&
            this.isEditable(leaving);

        // Step 2: remove from activation maps synchronously so a
        // rapid re-activate doesn't see stale instances.
        this.projectCRDTs.delete(projectID);
        this.crdtProviders.delete(projectID);
        this.presenceTrackers.delete(projectID);
        this.lastCRDTCodes.delete(projectID);
        this.confirmedSnapshots.delete(projectID);

        // Step 3: flush any queued realtime updates to peers.
        if (provider !== undefined) {
            try {
                await provider.stop();
            } catch (err) {
                console.error('deactivateCRDT: provider.stop failed', err);
            }
        }

        // Step 4: remove our presence doc.
        if (tracker !== undefined) {
            try {
                await tracker.stop();
            } catch (err) {
                console.error('deactivateCRDT: tracker.stop failed', err);
            }
        }

        // Destroy the Y.Doc — its state has already been captured.
        if (crdt !== undefined) crdt.destroy();

        // Step 5: kick off a save so the snapshot lands in Firestore, when
        // there is one to land.
        if (provider !== undefined && lastOut) {
            this.pendingLogCleanups.set(projectID, provider);
            // Nothing to save means the cloud already holds it all.
            if (
                !captured &&
                this.projectHistories.get(projectID)?.isUnsaved() === false
            )
                this.cleanUpdateLog(projectID);
        }
        // Leaving a project is when its list preview should catch up.
        this.flushHeldCards();
        if (captured) this.saveSoon();
    }

    /** Return the active presence tracker for this project, if any. The
     *  editor's RemoteCarets overlay binds to its reactive `peers` map. */
    getPresenceTracker(projectID: string): PresenceTracker | undefined {
        return this.presenceTrackers.get(projectID);
    }

    /** Returns the active ProjectCRDT for a project ID, or undefined when
     *  collaboration isn't active. Used by the realtime sync layer
     *  (Stage 3) and by tests. */
    getProjectCRDT(projectID: string): ProjectCRDT | undefined {
        return this.projectCRDTs.get(projectID);
    }

    /**
     * Fold an incoming remote project's CRDT snapshot into the active
     * local Y.Doc.
     *
     * # When this fires
     *
     * Every time Firestore hands us a remote copy of a project we're
     * already tracking — e.g. a peer just saved their changes and the
     * snapshot listener fires for us — we get to a fork in the road:
     * the metadata merge in {@link track} handles every field except
     * source code, and this method handles the source code.
     *
     * # Why we fold instead of overwrite
     *
     * The naive option would be "replace our local Y.Doc with the
     * remote snapshot." That would lose any local edits that haven't
     * been written to the cloud yet. Yjs gives us a better option:
     * its binary update format is *commutative* and *idempotent*, so
     * passing the remote snapshot through Y.applyUpdateV2 *merges*
     * the remote state into ours — both sides' edits survive,
     * regardless of which side has more recent changes.
     *
     * No-op when collaboration isn't active locally (no Y.Doc to fold
     * into) or when the remote has no snapshot to apply (it's still
     * a solo or never-promoted project on that side).
     */
    private foldRemoteCRDT(
        remote: Project,
        localTimestampBeforeMerge: number,
    ): void {
        const crdt = this.projectCRDTs.get(remote.getID());
        if (crdt === undefined) return;

        const remoteSources = remote.getSources();

        // Snapshot of the Y.Doc text per source *before* we fold any
        // remote bytes. We need this to tell apart two scenarios that
        // both leave Y.Doc text disagreeing with remote.code:
        //   (a) the snapshot fed Yjs real new operations and the
        //       merge interleaved them with ours by clientID — Y.Doc
        //       text is the authoritative converged state, even
        //       though it doesn't match remote.code byte-for-byte.
        //   (b) the snapshot was stale (or missing) and the remote's
        //       fresh source.code came in via a non-CRDT write — we
        //       must replay that text into the Y.Doc ourselves or
        //       the editor will never see it.
        const beforeApply = remoteSources.map((_, i) => crdt.getCode(i));

        const snapshot = remote.getCRDTSnapshot();
        const remoteHasCRDT = snapshot !== null && snapshot.length > 0;
        if (remoteHasCRDT) {
            try {
                const bytes = decodeCRDTSnapshot(snapshot);
                crdt.applyRemoteUpdate(bytes);
            } catch (err) {
                console.error('Failed to fold remote CRDT snapshot', err);
            }
        }

        // For each source: if applying the snapshot already moved the
        // Y.Doc, we're in case (a) — trust Yjs. If the remote carries a
        // CRDT snapshot at all, the merged Y.Doc is the authoritative
        // converged state and we must never second-guess it with the
        // plain `code` view: that materialized view can momentarily
        // trail its own snapshot while a peer is typing, and replaying
        // it would delete already-converged characters (the live-coediting
        // "dropped character" bug). If the Y.Doc is unchanged, the remote
        // carries NO snapshot, AND it still doesn't match remote.code,
        // we're in case (b) — a genuinely non-CRDT writer (Cloud Function
        // rename, admin-side write, test helper writing `sources`
        // directly, pre-v8 client), all of which write crdt=null. Apply
        // that text as a 'remote' edit so the Y.Doc → Source bridge in
        // activateCRDT lands it in history and the editor re-renders.
        // Case (b) is only safe when the remote project doc is at least
        // as fresh as our local in-memory project was *before* this
        // snapshot's merge bumped it. Otherwise the snapshot is a stale
        // echo of an earlier save (e.g. our own or a peer's) that
        // doesn't yet include local typing we've done since — applying
        // it would roll back the Y.Doc to the older code and silently
        // delete those unpublished characters. The legitimate case-(b)
        // scenarios all carry a fresh `timestamp` and pass this gate.
        const remoteIsFreshEnoughForCaseB =
            remote.getTimestamp() >= localTimestampBeforeMerge;
        const tracked = this.lastCRDTCodes.get(remote.getID()) ?? [];
        let trackedChanged = false;
        for (const [i, remoteSource] of remoteSources.entries()) {
            const postApplyCode = crdt.getCode(i);
            const remoteCode = remoteSource.code.toString();
            if (postApplyCode === remoteCode) continue;
            const snapshotChangedSource = postApplyCode !== beforeApply[i];
            if (
                !shouldReplayRemotePlainCode({
                    remoteHasCRDT,
                    snapshotChangedSource,
                    fresh: remoteIsFreshEnoughForCaseB,
                })
            )
                continue;
            crdt.applyLocalEdit(i, postApplyCode, remoteCode, 'remote');
            tracked[i] = remoteCode;
            trackedChanged = true;
        }
        if (trackedChanged) this.lastCRDTCodes.set(remote.getID(), tracked);
    }

    /** If a CRDT session is active for this project, return a copy of the
     *  project with `crdt` set to the current snapshot bytes. Otherwise
     *  returns the project unchanged. Called from persist() so saves
     *  always carry the latest Yjs state. */
    private withCRDTSnapshot(project: Project): Project {
        const crdt = this.projectCRDTs.get(project.getID());
        if (crdt === undefined) return project;
        return project.withCRDTSnapshot(crdt.encode());
    }

    /** When a CRDT session is active for the given project, apply the
     *  per-source code diff between the previously cached materialized
     *  text and this revision's text. This drives Y.Text mutations
     *  during normal editing without changing the editor's call sites. */
    private applyCRDTDiff(project: Project): void {
        const id = project.getID();
        const crdt = this.projectCRDTs.get(id);
        if (crdt === undefined) return;
        const codes = project.getSources().map((s) => s.code.toString());
        const previous = this.lastCRDTCodes.get(id) ?? [];
        for (const [i, newCode] of codes.entries()) {
            const oldCode = previous[i] ?? '';
            if (oldCode !== newCode)
                crdt.applyLocalEdit(i, oldCode, newCode, 'local');
        }
        this.lastCRDTCodes.set(id, codes);
    }

    /** Create a project and return it's ID */
    create(locales: LocaleText[], code = '', galleryID?: string) {
        const userID = this.database.getUserID();
        // Make the new project
        const newProject = Project.make(
            null,
            '',
            // Recognize typed keyword words from the very first keystroke, just as
            // deserialization does — without this, words like `true` stay plain
            // names until the project is reloaded.
            new Source(
                // Every caller passes the chosen locales, which are never empty;
                // reading the first one's word threw before this said so.
                must(locales[0], 'a locale to name the new source after')
                    .glossary.start.word,
                code,
                buildKeywordIndex(locales.map((l) => l.keyword)),
            ),
            [],
            // The project starts with all of the locales currently selected in the config.
            locales,
            // User owns the project
            userID,
            // No collaborators
            [],
            // Not public
            false,
            // No carets yet
            undefined,
            // Yes listed
            true,
            // Not archived
            false,
            // Not yet persisted
            false,
            // Optional gallery ID
            galleryID ?? null,
            // Unknown moderation state
            unknownFlags(),
        );

        // Track the new project, and request that it be persisted.
        this.track(newProject, true, PersistenceType.Online, false);

        // Return it's new ID
        return newProject.getID();
    }

    copy(project: Project, newOwner: string | null, gallery: string | null) {
        const clone = project.copy(newOwner).withGallery(gallery);

        this.track(clone, true, PersistenceType.Online, false);
        return clone.getID();
    }

    /** Returns the current version of the project with the given ID, if it exists. */
    async get(id: string): Promise<Project | undefined> {
        // First, check read only projects.
        const readonly = this.readonlyProjects.get(id);
        if (readonly) return readonly;

        // Is this an example? Load the example in the viewer's chosen locales
        // (per-locale translations, composited when several are chosen).
        if (id.startsWith(ExamplePrefix)) {
            const serialized = await getExample(
                id,
                this.database.Locales.getLocales().map(localeToString),
            );
            // Through `withKits`, like every other project: an example may borrow a
            // kit (#8), and returning it unresolved left the borrow reporting
            // `UnknownKit` forever. Costs nothing for the examples that borrow
            // nothing, which is all but a few — `withKits` returns immediately when
            // `kitsNeededBy` is empty.
            const project = await (serialized === undefined
                ? undefined
                : this.withKits(
                      await Project.deserialize(
                          this.database.Locales,
                          serialized,
                      ),
                  ));
            this.readonlyProjects.set(id, project);
            return project;
        }

        // First, check memory. If it's in the local DB, it should be in memory.
        const held = this.projectHistories.get(id);
        const project = held?.getCurrent();
        // A copy left on a curator's device from when it held their galleries'
        // projects as its own. Nothing listens for it now, so it is as old as
        // that session: the cloud is asked, which also sets it aside as a
        // read-only copy the open project page keeps current.
        const reader = this.database.getUserID();
        const leftover =
            held !== undefined &&
            project !== undefined &&
            firestore !== undefined &&
            reader !== null &&
            project.getOwner() !== null &&
            !project.hasContributor(reader) &&
            held.getCodeState() === 'saved';
        // Offline there is nothing to ask, and waiting out the read's budget
        // would hold the page for that long.
        const offline =
            typeof navigator !== 'undefined' && navigator.onLine === false;
        if (project !== undefined && (!leftover || offline)) return project;

        // Not there? Check the local database. We may not have finished hydrating yet.
        if (this.IndexedDBSupported && !leftover) {
            const localProject = await this.localDB.getProject(id);
            if (localProject !== undefined) {
                const proj = await this.deserialize(localProject);
                if (proj) {
                    // A row from this device, read ahead of hydration: say so,
                    // and say whether it holds an edit the cloud never
                    // confirmed, so that a cloud copy arriving next is merged
                    // with it by the same rule hydration uses.
                    const dirty = (
                        await this.localDB.getDirty(Domain.Projects)
                    ).includes(id);
                    const history = this.track(
                        proj,
                        true,
                        proj.isLocalOnly()
                            ? PersistenceType.Local
                            : PersistenceType.Online,
                        false,
                        false,
                        { initial: true, dirty },
                    );
                    return history?.getCurrent() ?? proj;
                }
            }
        }

        // Not there? See if Firebase has it.
        if (firestore) {
            try {
                const projectDoc = await this.database.read(
                    getDoc(doc(firestore, ProjectsCollection, id)),
                );
                if (projectDoc.exists()) {
                    const user = this.database.getUser();

                    const raw = projectDoc.data();
                    const upgraded = needsSchemaUpgrade(raw);
                    const project = await this.parseProject(raw);
                    if (project !== undefined) {
                        const isOwnerOrCollaborator =
                            user !== null && project.hasContributor(user.uid);

                        this.track(
                            project,
                            isOwnerOrCollaborator,
                            PersistenceType.Online,
                            // Just read from the cloud, so it's saved — unless
                            // it needs the schema-upgrade backfill, which only
                            // contributors perform (mirrors
                            // handleProjectsSnapshot: a curator opening a
                            // student's doc must not rewrite it).
                            isOwnerOrCollaborator ? !upgraded : true,
                        );
                    }
                    return project;
                }
            } catch (err) {
                // Unreachable: the copy this device holds is better than none.
                return leftover ? project : undefined;
            }
        }

        return undefined;
    }

    /**
     * Up to `max` public projects remixed from `id`, most recently edited first.
     *
     * This is a plain client query rather than a cloud function because the
     * first `allow read` clause in firestore.rules is `resource.data.public`,
     * so constraining the query to `public == true` makes it provably safe.
     * Needs the (remixOf, public, timestamp) composite index in
     * firestore.indexes.json; the emulator ignores indexes, so a missing one
     * only surfaces against real Firestore.
     *
     * Concurrent calls share one query because the share dialog's body is
     * mounted several times at once — OverflowToolbar renders an inert
     * measurement clone of each toolbar item, including the share dialog —
     * so without this, opening the dialog once would fire the same query
     * two to four times. The entry is dropped once the query settles rather
     * than kept for the session: whether a remix is listed depends on its
     * creator making it public, which can happen while this dialog is open,
     * and a cached empty result would keep reporting "no remixes" until
     * reload.
     */
    getRemixes(id: ProjectID, max = 3): Promise<Project[]> {
        const inFlight = this.remixQueries.get(id);
        if (inFlight !== undefined) return inFlight;
        const results = this.queryRemixes(id, max).finally(() =>
            this.remixQueries.delete(id),
        );
        this.remixQueries.set(id, results);
        return results;
    }

    private async queryRemixes(id: ProjectID, max: number): Promise<Project[]> {
        const fs = firestore;
        if (fs === undefined) return [];
        try {
            // Over-fetch so archived and unlisted remixes can be dropped below
            // without adding two more equality filters, and index fields, to a
            // query that returns at most three rows.
            const remixes = await this.database.read(
                getDocs(
                    query(
                        collection(fs, ProjectsCollection),
                        where('remixOf', '==', id),
                        where('public', '==', true),
                        orderBy('timestamp', 'desc'),
                        limit(max * 2),
                    ),
                ),
            );
            const projects: Project[] = [];
            for (const remix of remixes.docs) {
                if (projects.length >= max) break;
                // Deliberately not tracked or cached in readonlyProjects: these
                // are display-only tiles, and caching one the viewer actually
                // owns would make `get` hand back a read-only copy later.
                const project = await this.parseProject(remix.data());
                if (
                    project !== undefined &&
                    project.isListed() &&
                    !project.isArchived()
                )
                    projects.push(project);
            }
            return projects;
        } catch (_) {
            // Provenance is never load-bearing; an offline or unindexed query
            // just means we show no remixes.
            return [];
        }
    }

    /**
     * Given a project that is assumed to be editable, find it's history, and then edit it.
     * @param project The revised project
     * @param remember If true, keeps the current version of the project in the history, otherwise replaces it.
     * @param persist If true, try to save the change to disk and the cloud
     * @param dynamic
     *
     * Returns true if the edit was successful, false if it was not.
     * */
    async edit(
        project: Project,
        remember: boolean,
        persist: boolean,
        dynamic: boolean = false,
        when: 'immediate' | 'soon' = 'soon',
    ): Promise<EditFailure | undefined> {
        // A read-only session looking at somebody else's Wordplay (#1313)
        // changes nothing of theirs. Refused here rather than through
        // isEditable(): the ReadOnly branch at the bottom is the `else` of
        // `if (history)`, and any project a proxy has opened *has* a history,
        // so that branch is unreachable for exactly the case that matters.
        // Callers already render this failure, so nothing new is invented.
        if (isProxySession()) return EditFailure.ReadOnly;

        if (project.getSourceByteSize() > MAX_PROJECT_BYTE_SIZE)
            return EditFailure.TooLarge;

        // Notify any listeners of this new project.
        this.listeners
            .get(project.getID())
            ?.forEach((listener) => listener(project));

        // If the borrows changed, the kits they name have to be fetched — otherwise
        // adding one to an open project does nothing until the next reload.
        this.resolveKitsSoon(project);

        // Update or create a history for this project.
        const history = this.projectHistories.get(project.getID());
        if (history) {
            // Bump per-field stamps for every metadata field whose value
            // changed between the prior version and this one, tagged with
            // this device's writer ID. This is what makes the remote-side
            // merge in track() above pick the right side per field.
            const stamped = project
                .bumpStampsFrom(
                    history.getCurrent(),
                    this.database.getWriterID(),
                )
                .withNewTime();

            // If a CRDT session is active for this project, apply the
            // text diff between the prior code and the new code to each
            // source's Y.Text. The CRDT is the source of truth for code
            // while collaboration is live, and its snapshot will be
            // encoded into the project doc at persist() time.
            this.applyCRDTDiff(stamped);

            // Code changed here is this tab's to protect until it is saved.
            const typed = !sameCode(stamped, history.getCurrent());

            // Save the project with a new time.
            const success = history.edit(stamped, remember, dynamic);
            if (typed) history.markCode('typed');

            // If the save was successful, update the projects and persist if asked.
            if (success === true) {
                // Save according to the requested policy.
                if (persist)
                    if (when === 'immediate') await this.persist();
                    else this.saveSoon();

                return undefined;
            } else return EditFailure.Infinite;
        }
        // No history? Directly edit the project in the database, if connected and asked to save the edit.
        // This is likely an edit by a curator of a gallery, e.g., removing a project from a collection.
        else if (firestore && persist) {
            // Curator editing a project they have no local history for (e.g.
            // removing it from a gallery). There's no CRDT history to replay, so
            // fire-and-forget (a setDoc resolves only on server ack and would
            // otherwise hang the action offline) and surface a SaveFailure on
            // rejection instead of dropping the edit silently with no feedback.
            const serialized = project.serialize();
            const batch = writeBatch(firestore);
            batch.set(
                doc(firestore, ProjectsCollection, serialized.id),
                serialized,
            );
            batch.set(
                doc(firestore, ProjectCardsCollection, serialized.id),
                project.getCard(),
            );
            void this.database.track(batch.commit()).catch((error) =>
                this.database.setSaveFailures([
                    {
                        projectId: project.getID(),
                        projectName: project.getName(),
                        reason: SaveFailureReason.FirestoreBatchFailed,
                        detail: firebaseErrorDetail(error),
                    },
                ]),
            );
            return undefined;
        }
        // Not editable? Return false.
        else return EditFailure.ReadOnly;
    }

    /**
     * Persist a freshly-extracted auto preview for the project. No-ops if
     * the project's current preview is `manual` (the user has pinned a
     * glyph), or if we have no editable history for this project (e.g. it's
     * a read-only public project we're only viewing — the caller should
     * keep the computed preview in component state instead). Called from
     * ProjectView's auto-update effect and from the on-demand preview
     * queue's editable-project success path.
     */
    setAutoPreview(
        id: string,
        extracted: {
            text: string;
            foreground: string | null;
            background: string | null;
            face: string | null;
            characterName: string | null;
        },
    ): void {
        const history = this.projectHistories.get(id);
        if (!history) return;
        const current = history.getCurrent();
        const preview = current.getPreview();
        if (preview?.mode === 'manual') return;
        // Opening a project computes the preview it already has. Writing it
        // again would send this device's whole copy of the project, with a
        // new timestamp, before the cloud's copy has necessarily arrived —
        // so merely looking at a project could replace newer work elsewhere.
        if (
            preview !== undefined &&
            preview.text === extracted.text &&
            preview.foreground === extracted.foreground &&
            preview.background === extracted.background &&
            preview.face === extracted.face &&
            preview.characterName === extracted.characterName
        )
            return;
        this.edit(
            current.withPreview({ mode: 'auto', ...extracted }),
            false,
            true,
        );
    }

    /**
     * Pin a single-grapheme glyph as the project's preview. Manual previews
     * are never overwritten by the auto-update flow.
     */
    setManualPreview(id: string, text: string): void {
        const history = this.projectHistories.get(id);
        if (!history) return;
        const current = history.getCurrent();
        this.edit(
            current.withPreview({
                mode: 'manual',
                text,
                foreground: null,
                background: null,
                face: null,
                characterName: null,
            }),
            false,
            true,
        );
    }

    /**
     * Clear an existing manual preview, returning the project to auto mode.
     * The next ProjectView open or queued compute will repopulate the text.
     */
    clearManualPreview(id: string): void {
        const history = this.projectHistories.get(id);
        if (!history) return;
        const current = history.getCurrent();
        this.edit(current.withPreview(undefined), false, true);
    }

    /**
     * True if the current user can save changes to this project. Mirrors
     * the predicate used by ProjectPreview's `editable` derivation and by
     * the share dialog visibility rules.
     */
    isEditable(project: Project): boolean {
        // A proxy session may look at anything that creator can and change
        // none of it (#1313). Answering false here is what stops the editor
        // offering edits, stops a project tile writing back the preview it just
        // computed, and passes `writable: false` to the CRDT provider so it
        // never attaches its local-to-remote handler.
        if (isProxySession()) return false;
        const user = this.database.getUser();
        if (user === null) return false;
        return project.hasContributor(user.uid);
    }

    /** Archive/unarchive the project with the given ID, if it exists */
    async archiveProject(id: string, archive: boolean) {
        // For now, we don't actually delete projects, we just mark them archived.
        // This prevents accidental data loss.
        const history = this.projectHistories.get(id);
        if (history) {
            const current = history.getCurrent();

            // Archiving is the owner's decision: an archived project is
            // deleted after a month, and it is archived for everyone.
            const owner = current.getOwner();
            if (owner !== null && owner !== this.database.getUserID()) return;

            // If the project is in a gallery, remove it.
            const gallery = current.getGallery();
            if (gallery)
                await this.database.Galleries.removeProject(current, gallery);

            // Mark the project archived after its removed from the gallery.
            // Read it again: the removal changed it, and so may have typing.
            this.edit(history.getCurrent().asArchived(archive), false, true);
        }
    }

    async deleteOwnedProjects() {
        // Delete all projects that this user owns.
        const ownerID = this.database.getUserID();
        for (const history of this.projectHistories.values())
            if (
                history.getPersisted() !== PersistenceType.None &&
                history.getCurrent().getOwner() === ownerID
            )
                await this.deleteProject(history.id);
        await this.deleteLocal();
    }

    /** Permanently delete this project from the local and cloud database. */
    async deleteProject(id: string) {
        // No firestore access? Bail.
        if (firestore === undefined) return;

        // Get the project
        const project = await this.get(id);
        if (project === undefined) return;

        // Remove the project from it's gallery.
        const gallery = project.getGallery();
        if (gallery)
            await this.database.Galleries.removeProject(project, gallery);

        // Delete the corresponding chat, if there is one — before the project,
        // and awaited. The chat rules read the project to check that whoever is
        // deleting owns it, so deleting the project first would leave nothing
        // to check against and orphan the chat, which would keep granting its
        // participants read access to a conversation whose project is gone.
        await this.database.Chats.deleteChat(id);

        // Delete the project and its card together, so no list shows a tile
        // for a project that is gone.
        const batch = writeBatch(firestore);
        batch.delete(doc(firestore, ProjectsCollection, id));
        batch.delete(doc(firestore, ProjectCardsCollection, id));
        await this.database.track(batch.commit());
        this.sentCards.delete(id);
        this.heldCards.delete(id);

        // Delete from the local cache.
        this.deleteLocalProject(id);
    }

    /**
     * Track an example project so it can be edited and undone in place. It is never
     * saved and never listed, so it costs nothing beyond the history in memory.
     */
    trackEphemeral(project: Project): ProjectHistory | undefined {
        return this.track(project, true, PersistenceType.None, true);
    }

    /** Whether the given project is an ephemeral example rather than someone's project. */
    isEphemeral(id: string): boolean {
        return (
            this.projectHistories.get(id)?.getPersisted() ===
            PersistenceType.None
        );
    }

    /** Stop tracking an ephemeral project. Unlike deleting, touches no database or setting, since it was never in one. */
    forget(id: string) {
        if (this.isEphemeral(id)) this.projectHistories.delete(id);
    }

    /** Delete project locally */
    async deleteLocalProject(id: string) {
        // Delete from the local cache.
        await this.localDB.deleteProject(id);
        void this.localDB.markClean(Domain.Projects, id);

        // Drop the project's persisted view state: caret positions, folds, and
        // the writing layout chosen per source.
        this.database.Settings.removeProjectCarets(id);
        this.database.Settings.removeProjectFolds(id);
        this.database.Settings.removeSourceWriting(id);

        // Untrack the project from both editable and read-only caches.
        this.projectHistories.delete(id);
        this.readonlyProjects.delete(id);

        // Tear down any active CRDT session and its Firestore provider.
        // Unlike deactivateCRDT we don't try to persist the snapshot —
        // the project is gone. The flush inside provider.stop() may end
        // up writing to a deleted project's subcollection, but the
        // compactor cleans up orphan updates and the security rules
        // would reject the write anyway after the parent doc deletion
        // propagates.
        this.stopSession(id);
    }

    /** Record that these projects reached the cloud: mark each history saved and
     *  clear its durable dirty row so it isn't replayed on the next load.
     *
     *  Only mark a history saved if its current version is still the exact one
     *  we sent. If reviseProject() ran during the commit, getCurrent() points at
     *  a new object (history.edit always assigns a fresh Project) and the edit
     *  it made hasn't been written, so we leave it unsaved — and schedule
     *  another round, rather than relying on that concurrent edit to have
     *  scheduled one, which would otherwise leave the edit sitting unsaved. */
    private confirmSaved(entries: WriteEntry[], trace: PersistTrace) {
        let skipped = false;
        for (const { history, sentVersion, serialized, card } of entries) {
            // Sent is sent, whether or not the project has moved on since.
            if (card !== undefined) this.noteCardSent(card);
            if (history.getCurrent() !== sentVersion) {
                trace.skippedByIdentityGuard++;
                skipped = true;
                continue;
            }
            history.markSaved();
            trace.marked++;
            if (this.IndexedDBSupported)
                void this.localDB.markClean(
                    Domain.Projects,
                    sentVersion.getID(),
                );
            if (serialized.crdt !== null)
                this.confirmedSnapshots.set(serialized.id, serialized.crdt);
            this.cleanUpdateLog(serialized.id);
        }
        if (skipped) this.saveSoon();
    }

    private noteCardSent(card: ProjectCard) {
        this.sentCards.set(card.id, sentCard(card, Date.now()));
        this.heldCards.delete(card.id);
    }

    /** Send a card by itself: one held for its preview, or one a batch could
     *  not carry. Best effort, since the next session's check repairs a miss. */
    private async sendCard(card: ProjectCard) {
        if (firestore === undefined) return;
        try {
            await this.database.write(
                setDoc(doc(firestore, ProjectCardsCollection, card.id), card),
            );
            this.noteCardSent(card);
        } catch (error) {
            console.error('project card not written', card.id, error);
        }
    }

    /** Remember that a project's card is behind by a preview, and come back
     *  for it within a minute. */
    private holdCard(projectID: string) {
        this.heldCards.add(projectID);
        this.cardTimer ??= setTimeout(
            () => this.flushHeldCards(),
            PreviewCardHoldMs,
        );
    }

    /** Send every card held back for its preview. */
    private flushHeldCards() {
        clearTimeout(this.cardTimer);
        this.cardTimer = undefined;
        const held = [...this.heldCards];
        this.heldCards.clear();
        for (const id of held) {
            const history = this.projectHistories.get(id);
            if (history === undefined) continue;
            // An unsaved project's next save carries its card, so only stop
            // that save from holding the preview back again. Sent alone, the
            // card could say what the cloud's project does not yet.
            if (history.isUnsaved()) {
                const sent = this.sentCards.get(id);
                if (sent !== undefined)
                    this.sentCards.set(id, { ...sent, previewAt: 0 });
                this.saveSoon();
            } else void this.sendCard(history.getCurrent().getCard());
        }
    }

    /**
     * Once a session, hold this account's cards to its projects: write the
     * ones that are missing or say something else, and delete the ones whose
     * project is gone. This is what repairs a save from a tab still running
     * code that wrote no card, and anything the backfill missed.
     */
    private async reconcileCards() {
        const uid = this.database.getUserID();
        const db = firestore;
        if (db === undefined || uid === null || this.reconciledAs === uid)
            return;
        this.reconciledAs = uid;
        try {
            const cards = collection(db, ProjectCardsCollection);
            const [owned, shared] = await Promise.all([
                getDocs(query(cards, where('owner', '==', uid))),
                getDocs(
                    query(cards, where('collaborators', 'array-contains', uid)),
                ),
            ]);
            // Signed out or switched while reading: these are not ours to fix.
            if (this.reconciledAs !== uid) return;
            const stored = new Map<string, unknown>();
            for (const snapshot of [owned, shared])
                for (const card of snapshot.docs)
                    stored.set(card.id, card.data());

            // Only what the cloud holds as this device does: an unsaved
            // project's card goes with its save.
            const projects: ProjectCard[] = [];
            const unsettled = new Set<string>();
            for (const [id, history] of this.projectHistories) {
                const project = history.getCurrent();
                if (!project.isPersisted() || !project.hasContributor(uid))
                    continue;
                if (history.isUnsaved()) unsettled.add(id);
                else projects.push(project.getCard());
            }
            const plan = planCardRepairs(projects, stored, uid, unsettled);
            const now = Date.now();
            for (const [id, card] of plan.settled)
                if (!this.sentCards.has(id))
                    this.sentCards.set(id, sentCard(card, 0));

            type Repair =
                | { kind: 'set'; card: ProjectCard }
                | { kind: 'delete'; id: string };
            const writes: Repair[] = [];
            for (const card of plan.write) writes.push({ kind: 'set', card });
            for (const id of plan.remove) writes.push({ kind: 'delete', id });
            for (
                let start = 0;
                start < writes.length;
                start += MAX_BATCH_LOOKUPS
            ) {
                const chunk = writes.slice(start, start + MAX_BATCH_LOOKUPS);
                const batch = writeBatch(db);
                for (const write of chunk)
                    if (write.kind === 'set')
                        batch.set(
                            doc(db, ProjectCardsCollection, write.card.id),
                            write.card,
                        );
                    else
                        batch.delete(doc(db, ProjectCardsCollection, write.id));
                try {
                    await this.database.write(batch.commit());
                    for (const write of chunk)
                        if (write.kind === 'set')
                            this.sentCards.set(
                                write.card.id,
                                sentCard(write.card, now),
                            );
                } catch (refused) {
                    // One card the rules refuse refuses the batch it is in,
                    // every session, so the rest go one at a time. A batch
                    // that never arrived is left for the next session.
                    if (this.database.isConnectivityError(refused)) continue;
                    for (const write of chunk) {
                        const ref = doc(
                            db,
                            ProjectCardsCollection,
                            write.kind === 'set' ? write.card.id : write.id,
                        );
                        try {
                            await this.database.write(
                                write.kind === 'set'
                                    ? setDoc(ref, write.card)
                                    : deleteDoc(ref),
                            );
                            if (write.kind === 'set')
                                this.sentCards.set(
                                    write.card.id,
                                    sentCard(write.card, now),
                                );
                        } catch (error) {
                            console.error('project card not repaired', error);
                        }
                    }
                }
            }
        } catch (error) {
            // Asked again next session; a card that is behind shows an old
            // tile, never code or access the project would not.
            console.error('project cards not checked', error);
        }
    }

    /**
     * Fold an open project's live-editing state into its history so the next
     * save carries it. Returns false, and changes nothing, when the cloud
     * already holds exactly this: closing a project or hiding its tab used to
     * rewrite the whole document every time, edited or not, and each rewrite
     * is delivered to everyone listening to the gallery it is in.
     */
    private captureSnapshot(projectID: string, crdt: ProjectCRDT): boolean {
        const history = this.projectHistories.get(projectID);
        if (history === undefined) return false;
        const encoded = crdt.encode();
        if (
            !history.isUnsaved() &&
            this.confirmedSnapshots.get(projectID) === encoded
        )
            return false;
        history.edit(
            history.getCurrent().withCRDTSnapshot(encoded),
            false,
            false,
        );
        return true;
    }

    /** Delete the update documents a departed session saw, now that the
     *  project's saved copy holds everything in them. Best effort: the
     *  scheduled sweep collects whatever this leaves. */
    private cleanUpdateLog(projectID: string) {
        const provider = this.pendingLogCleanups.get(projectID);
        if (provider === undefined) return;
        this.pendingLogCleanups.delete(projectID);
        // Reopened since: the new session will clean up when it leaves.
        if (this.crdtProviders.has(projectID)) return;
        void provider.deleteSeen().catch(() => undefined);
    }

    /** Write a project the cloud just sent to this device's storage, so a
     *  reload offline shows it. Not a save: nothing here is owed to the cloud. */
    private cacheLocally(history: ProjectHistory) {
        if (
            !this.IndexedDBSupported ||
            history.getPersisted() === PersistenceType.None
        )
            return;
        const row = this.withCRDTSnapshot(history.getCurrent()).serialize();
        this.trackedRows.note(row);
        void this.localDB.saveProjects([row]).catch(() => undefined);
    }

    /** Note that a write made outside {@link persist} reached the cloud. Only
     *  the version that was sent counts as saved; anything typed while the
     *  write was in flight still has to be sent. */
    confirmSent(sent: Project) {
        const history = this.projectHistories.get(sent.getID());
        if (history === undefined) return;
        if (history.getCurrent() === sent) {
            history.markSaved();
            if (this.IndexedDBSupported)
                void this.localDB.markClean(Domain.Projects, sent.getID());
        } else this.saveSoon();
    }

    /**
     * Save what is unsaved, one round at a time. A round that outlasted the
     * pause between saves (a commit waiting out its budget) was joined by the
     * next, and the two sent the same projects twice and marked each other's
     * saved. A call made during a round gets the one round that follows it,
     * which starts after the call and so holds whatever it was asked to save.
     *
     * Only the cloud waits its turn. An edit made while a commit hangs is
     * written to this device now, since a reload or a closed tab before the
     * next round would otherwise lose it.
     */
    persist(): Promise<void> {
        if (this.roundUnderway)
            void this.saveToDevice().then((failures) => {
                if (failures.length > 0)
                    this.database.setSaveFailures(failures);
            });
        return this.rounds();
    }

    private projectFailure(
        project: Project,
        reason: SaveFailure['reason'],
        detail?: string,
    ): SaveFailure {
        return {
            projectId: project.getID(),
            projectName: project.getName(),
            reason,
            detail,
        };
    }

    /** Every tracked project that is kept in the cloud. */
    private onlineHistories(): ProjectHistory[] {
        return Array.from(this.projectHistories.values()).filter(
            (history) => history.getPersisted() === PersistenceType.Online,
        );
    }

    /**
     * Write every unsaved project to this device, and remember which still owe
     * the cloud a save. Returns what could not be written. Never waits on the
     * cloud, so it is safe to run beside a round that is.
     */
    private async saveToDevice(): Promise<SaveFailure[]> {
        // Nothing a proxy session holds is theirs to save (#1313). Returned
        // before the owner backfill below, which would otherwise stamp an
        // ownerless project with the uid of the creator being looked at.
        if (isProxySession()) return [];

        const userID = this.database.getUserID();

        // Before doing anything, ensure all editable projects that don't have an owner have one.
        for (const [, history] of this.projectHistories)
            if (history.getCurrent().getOwner() === null && userID !== null)
                history.edit(history.getCurrent().withOwner(userID), true);

        // Only save unsaved local projects.
        const local = Array.from(this.projectHistories.values()).filter(
            (history) =>
                history.isUnsaved() &&
                (history.getPersisted() === PersistenceType.Local ||
                    history.getPersisted() === PersistenceType.Online),
        );

        const failures: SaveFailure[] = [];
        if (this.IndexedDBSupported) {
            try {
                // Await so a rejected write (e.g. QuotaExceededError when the
                // device is full) is actually caught here — saveProjects used to
                // be fire-and-forget, so the catch never ran and we'd report
                // "Saved" despite the local write failing.
                const rows = local.map((history) =>
                    this.withCRDTSnapshot(history.getCurrent()).serialize(),
                );
                // What this writes is what this already holds.
                for (const row of rows) this.trackedRows.note(row);
                await this.localDB.saveProjects(rows);
            } catch (err) {
                console.error(err);
                const detail = isQuotaError(err)
                    ? 'QuotaExceededError'
                    : err instanceof DOMException
                      ? err.name
                      : String(err);
                for (const history of local)
                    failures.push(
                        this.projectFailure(
                            history.getCurrent(),
                            // A local-only project (no cloud copy) that fails to
                            // write is real data loss → the louder reason that
                            // nudges sign-in; an Online project still has the
                            // cloud, so the gentler "not on this device" reason.
                            history.getPersisted() === PersistenceType.Local
                                ? SaveFailureReason.LocalProjectStorageFailed
                                : SaveFailureReason.IndexedDBWriteFailed,
                            detail,
                        ),
                    );
            }
            // After a (successful or failed) local write, warn once if storage
            // is nearly full — before the next write actually fails.
            void this.database.checkStorageHeadroom();
        } else {
            for (const history of local)
                failures.push(
                    this.projectFailure(
                        history.getCurrent(),
                        SaveFailureReason.IndexedDBUnsupported,
                    ),
                );
        }

        // Remember, durably, every account's project that still owes the
        // cloud a save. Without this an edit made while the session had
        // lapsed, or one held back for possible personal information, read as
        // saved after a reload: never sent, free to be replaced by the cloud's
        // copy, and wiped without warning. A project nobody owns is left out:
        // it was made signed out, and has no cloud to owe anything to.
        if (this.IndexedDBSupported)
            await Promise.all(
                this.onlineHistories()
                    .filter(
                        (history) =>
                            history.isUnsaved() &&
                            history.getCurrent().getOwner() !== null,
                    )
                    .map((history) =>
                        this.localDB.markDirty(Domain.Projects, history.id),
                    ),
            ).catch(() => undefined);

        return failures;
    }

    private async persistRound(): Promise<void> {
        if (isProxySession()) return;

        // Whatever asks for a save from here on starts a new wait.
        this.saveRequestedAt = undefined;

        // Note that we're saving.
        this.database.setStatus(SaveStatus.Saving, undefined);

        const userID = this.database.getUserID();

        // The device first. Per-project failures accumulate across both
        // phases; emitted as a single grouped error at the end of the function.
        const failures = await this.saveToDevice();

        const online = this.onlineHistories();

        // Dev-only breakdown of this round; filled in as we go and printed at
        // the end. See {@link tracePersist}.
        const trace: PersistTrace = {
            hasFirestore: firestore !== undefined,
            signedIn: userID !== null,
            online: online.length,
            unsaved: online.filter((history) => history.isUnsaved()).length,
            sendable: 0,
            chunks: 0,
            commits: [],
            marked: 0,
            skippedByIdentityGuard: 0,
            failures: 0,
        };

        // Whether any of those failures could succeed later. Only connectivity
        // ones can: a project that is too large, holds PII, or was refused will
        // fail the same way forever, and scheduling another round for it is a
        // spin rather than a recovery.
        let retryable = false;

        // Then, try to save them in Firebase if we have a user ID.
        if (firestore && userID) {
            // Only what this account may save. A project it merely reads can
            // be here from when curators kept editable copies; it owes the
            // cloud nothing unless it holds code the cloud never confirmed.
            const unsaved = online.filter((history) => {
                if (!history.isUnsaved()) return false;
                const current = history.getCurrent();
                if (
                    current.getOwner() === null ||
                    current.hasContributor(userID) ||
                    history.getCodeState() !== 'saved'
                )
                    return true;
                history.markSaved();
                return false;
            });

            // Separate public projects that may hold personal information
            // (never sent) from sendable ones. They fail online regardless
            // of network state, so record them up front; the rest are batched.
            const sendable: typeof unsaved = [];
            for (const history of unsaved) {
                const current = history.getCurrent();
                if (heldForPII(current))
                    failures.push(
                        this.projectFailure(
                            current,
                            SaveFailureReason.ProjectContainsPII,
                        ),
                    );
                else sendable.push(history);
            }
            trace.sendable = sendable.length;

            if (sendable.length > 0) {
                // Build a fresh write batch for each commit attempt — a
                // Firestore WriteBatch is single-use, so the
                // permission-denied retry below has to rebuild it.
                // sentVersions stays stable across attempts because the
                // version we *intended* to send doesn't change just
                // because the SDK rejected the previous attempt.
                const sentVersions = new Map<
                    (typeof sendable)[number],
                    Project
                >();
                for (const history of sendable)
                    sentVersions.set(history, history.getCurrent());

                // Persist a dirty flag for each project we're about to push, so
                // an edit whose commit doesn't confirm before a reload is
                // replayed on the next load (see trackLocal). Await + catch so a
                // full-storage rejection is surfaced (the storageFull banner,
                // consistent with the other dirty-row writes) instead of an
                // unhandled rejection; the cloud commit below still proceeds.
                if (this.IndexedDBSupported)
                    try {
                        await Promise.all(
                            Array.from(sentVersions.values()).map(
                                (sentVersion) =>
                                    this.localDB.markDirty(
                                        Domain.Projects,
                                        sentVersion.getID(),
                                    ),
                            ),
                        );
                    } catch (err) {
                        if (isQuotaError(err))
                            this.database.reportBanner(
                                (l) => l.ui.banner.storageFull,
                                err,
                            );
                        else console.error(err);
                    }

                // Capture into a local so the type narrowing from the
                // enclosing `if (firestore && userID)` carries into the
                // arrow function below.
                const db = firestore;

                // Serialize once, up front, so the document we measure is
                // exactly the document we send. A project bigger than
                // Firestore's per-document limit can never commit, and because
                // a batch is atomic it would fail every project batched with it
                // — on every attempt, forever. Report it on its own instead.
                const entries: WriteEntry[] = [];
                for (const [history, sentVersion] of sentVersions) {
                    // Mark it as persisted, since we're about to save it that way.
                    const serialized = this.withCRDTSnapshot(
                        sentVersion.asPersisted(),
                    ).serialize();
                    const bytes = serializedByteSize(serialized);
                    if (bytes > MAX_PROJECT_BYTE_SIZE)
                        failures.push(
                            this.projectFailure(
                                sentVersion,
                                SaveFailureReason.ProjectTooLarge,
                                `${bytes} bytes`,
                            ),
                        );
                    else {
                        // The card rides in the project's batch when it says
                        // something the cloud's doesn't. Typing changes
                        // nothing a card holds, so most saves carry none.
                        const card = sentVersion.getCard();
                        const decision = cardWrite(
                            this.sentCards.get(serialized.id),
                            card,
                            Date.now(),
                        );
                        if (decision === 'hold') this.holdCard(serialized.id);
                        entries.push({
                            history,
                            sentVersion,
                            serialized,
                            bytes,
                            card: decision === 'send' ? card : undefined,
                            lookups: decision === 'send' ? 1 : 0,
                        });
                    }
                }

                // Bounded by operation count AND payload size — see chunkWrites.
                const chunks = chunkWrites(entries);
                trace.chunks = chunks.length;

                for (const chunk of chunks) {
                    // Build a fresh write batch for each commit attempt — a
                    // Firestore WriteBatch is single-use, so the
                    // permission-denied retry below has to rebuild it.
                    const buildBatch = () => {
                        const batch = writeBatch(db);
                        for (const { serialized, card } of chunk) {
                            batch.set(
                                doc(db, ProjectsCollection, serialized.id),
                                serialized,
                            );
                            if (card !== undefined)
                                batch.set(
                                    doc(db, ProjectCardsCollection, card.id),
                                    card,
                                );
                        }
                        return batch;
                    };

                    let commitError: unknown = undefined;
                    try {
                        // write() rather than track(): we act on the outcome
                        // here, and an unreachable backend makes a commit hang
                        // rather than reject, which would strand persist()
                        // before it could mark anything saved OR record a
                        // failure. write() races a timeout for a definite answer.
                        await this.database.write(buildBatch().commit());
                    } catch (error) {
                        commitError = error;
                    }

                    // If the only thing wrong is a stale auth token (the
                    // common case for a long editing session where the
                    // event loop has been starved enough to skip the
                    // 55-minute refresh), force a refresh and try once
                    // more. The Firestore rule allows owner/collaborator
                    // writes; a real permission-denied here is rare and
                    // the retry will just fail the same way.
                    const auth =
                        commitError instanceof FirebaseError &&
                        commitError.code === 'permission-denied'
                            ? await ensureAuth()
                            : undefined;
                    if (
                        auth?.currentUser !== undefined &&
                        auth?.currentUser !== null
                    ) {
                        try {
                            await auth.currentUser.getIdToken(true);
                            await this.database.write(buildBatch().commit());
                            commitError = undefined;
                        } catch (retryError) {
                            commitError = retryError;
                        }
                    }

                    if (commitError === undefined) {
                        trace.commits.push('ok');
                        this.confirmSaved(chunk, trace);
                        continue;
                    }

                    if (commitError instanceof FirebaseError) {
                        console.error(commitError.code);
                        console.error(commitError.message);
                    }
                    trace.commits.push(
                        commitError instanceof FirebaseError
                            ? commitError.code
                            : (firebaseErrorDetail(commitError) ?? 'error'),
                    );

                    // If the backend is simply unreachable, every project in the
                    // chunk failed for the same reason and retrying them one at
                    // a time would just burn one timeout per project. Report
                    // the chunk and move on; the next round retries it.
                    if (this.database.isConnectivityError(commitError)) {
                        const detail = firebaseErrorDetail(commitError);
                        for (const { sentVersion } of chunk)
                            failures.push(
                                this.projectFailure(
                                    sentVersion,
                                    SaveFailureReason.FirestoreBatchFailed,
                                    detail,
                                ),
                            );
                        retryable = true;
                        continue;
                    }

                    // Otherwise the batch was atomic, so nothing in this chunk
                    // wrote — including the projects that were perfectly fine.
                    // Retry them one document at a time so a single unwritable
                    // project can't hold the rest hostage on every attempt,
                    // which is how a backlog of "unsaved" projects accumulates
                    // and never drains.
                    for (const entry of chunk) {
                        try {
                            await this.database.write(
                                setDoc(
                                    doc(
                                        db,
                                        ProjectsCollection,
                                        entry.serialized.id,
                                    ),
                                    entry.serialized,
                                ),
                            );
                            // The project alone, so a refused card can never
                            // hold a save back; then its card, on its own.
                            this.confirmSaved(
                                [{ ...entry, card: undefined }],
                                trace,
                            );
                            if (entry.card !== undefined)
                                await this.sendCard(entry.card);
                        } catch (error) {
                            failures.push(
                                this.projectFailure(
                                    entry.sentVersion,
                                    SaveFailureReason.FirestoreBatchFailed,
                                    firebaseErrorDetail(error),
                                ),
                            );
                            if (this.database.isConnectivityError(error))
                                retryable = true;
                        }
                    }
                }
            }
        } else if (userID !== null) {
            // Signed in but no Firestore at all — we were supposed to have a
            // cloud target and don't, so these projects can't sync and the user
            // needs to know. (Being signed out is NOT reported here: the status
            // already reads "saved on this device", which is the truth for a
            // creator who hasn't signed in.)
            for (const history of online.filter((h) => h.isUnsaved()))
                failures.push(
                    this.projectFailure(
                        history.getCurrent(),
                        SaveFailureReason.NoCloudTarget,
                    ),
                );
        }

        trace.failures = failures.length;
        tracePersist(trace);

        // A round that lost work to an unreachable backend has to come back for
        // it. Nothing else will: `flushUnsavedWork` waits on a browser `online`
        // event or a reachability recovery, and neither fires for a commit that
        // simply took longer than its budget — so before this, a first save that
        // timed out left the project local-only until the creator edited it
        // again. Backed off so an outage is a slow poll rather than one hanging
        // commit per second.
        if (retryable) this.saveLater(nextSaveRetryDelay(this.saveAttempts++));
        else this.saveAttempts = 0;

        if (failures.length > 0) this.database.setSaveFailures(failures);
        // Only claim "saved" when nothing is actually left unsaved. The status
        // used to reflect only the last write attempt, so it could read "saved
        // online" while projects sat dirty — the contradiction that hid a
        // growing backlog for weeks. Signed-out sessions keep the old behavior;
        // their work really is saved, just locally.
        else if (userID !== null && online.some((h) => h.isUnsaved()))
            this.database.setStatus(
                SaveStatus.Error,
                (l) => l.ui.project.save.projectsNotSavingOnline,
            );
        else this.database.setStatus(SaveStatus.Saved, undefined);
    }

    /** Shorthand for revising nodes in a project */
    revise(project: Project, revisions: [Node, Node | undefined][]) {
        const newProject = project.withRevisedNodes(revisions);
        this.reviseProject(newProject);
        return newProject;
    }

    /** Replaces the project with the given project, adding the current version to the history, and erasing the future, if there is any. */
    reviseProject(
        revised: Project,
        remember = true,
        dynamic = false,
    ): Promise<EditFailure | undefined> {
        return this.edit(revised, remember, true, dynamic);
    }

    /** Pending kit resolution per project, so typing a borrow doesn't fetch on every key. */
    private kitResolutions = new Map<string, NodeJS.Timeout>();

    /**
     * Re-resolve a project's kits when its borrows change.
     *
     * Resolving on load alone is not enough: adding `↓ @amy/colors 3` to a project that is
     * already open would otherwise do nothing until the next reload, which reads as the
     * feature being broken. Debounced because the borrow set changes on every keystroke
     * while it is being typed, and each distinct kit costs a fetch the first time.
     */
    private resolveKitsSoon(project: Project) {
        const id = project.getID();
        const needed = kitsNeededBy(project).map(({ ref, version }) =>
            dependencyKey(ref, version),
        );
        // Nothing to do when the borrows name exactly what is already resolved. This is
        // also what stops the re-emit below from looping: the second pass finds no change.
        const resolved = project.getResolvedKitKeys();
        if (
            needed.length === resolved.length &&
            needed.every((key) => resolved.includes(key))
        )
            return;

        const pending = this.kitResolutions.get(id);
        if (pending) clearTimeout(pending);
        this.kitResolutions.set(
            id,
            setTimeout(() => {
                this.kitResolutions.delete(id);
                const current = this.projectHistories.get(id)?.getCurrent();
                if (current === undefined) return;
                void this.database
                    .loadKits()
                    .then((kits) => resolveKits(current, kits))
                    .then((map) => {
                        // Only if nothing else has replaced it meanwhile.
                        if (
                            this.projectHistories.get(id)?.getCurrent() !==
                            current
                        )
                            return;
                        void this.edit(
                            current.withDependencies(map),
                            false,
                            false,
                        );
                    })
                    .catch(() => undefined);
            }, 600),
        );
    }

    /** Gets the project history for the given project ID, if there is one. */
    getHistory(id: string) {
        return this.projectHistories.get(id);
    }

    /** Given a project ID and direction, undo or redo */
    async undoRedo(
        id: string,
        direction: -1 | 1,
    ): Promise<Project | undefined> {
        const history = this.projectHistories.get(id);
        // No record of this project? Do nothing.
        if (history === undefined) return undefined;

        // Try to undo/redo
        const project = await history.undoRedo(direction);

        if (project) {
            // history.undoRedo rolls the project state back, but the
            // Y.Doc still holds the pre-undo content (and lastCRDTCodes
            // still mirrors it). Without resyncing here, three things
            // break:
            //   1. The caret-encoder effect in Editor.svelte fires off
            //      the newly-restored $caret, encodes a Y.RelativePosition
            //      against the stale Y.Text, and broadcasts a caret
            //      anchored to content the peer can't reconcile with
            //      our visible source.
            //   2. The next local edit's applyCRDTDiff would diff the
            //      undone source against the still-pre-undo
            //      lastCRDTCodes, producing a delta that effectively
            //      re-applies what we undid.
            //   3. Peers in a live session would never see our undo —
            //      their Y.Doc keeps the edits we just rolled back.
            // applyCRDTDiff handles all three: it mutates the Y.Text
            // to match the post-undo source, refreshes lastCRDTCodes,
            // and the provider publishes the resulting update to peers.
            this.applyCRDTDiff(project);
            this.saveSoon();
        }

        return project;
    }

    /**
     * Trigger a save to local storage and the remote database at some point in the future.
     * Should be called any time this.projects is modified.
     */
    saveSoon() {
        const now = Date.now();
        this.saveRequestedAt ??= now;
        this.saveLater(nextSaveDelay(now, this.saveRequestedAt));
    }

    /** Save what waited on a connection that is back. Every device hears that
     *  at once, so each waits a little longer by a roll of its own; an edit
     *  made meanwhile still saves at the usual pause. */
    saveOnceReconnected() {
        this.saveRequestedAt ??= Date.now();
        this.saveLater(reconnectDelay());
    }

    /**
     * The same, at a delay of our choosing — how {@link persist} comes back for
     * a round the cloud was unreachable for. It shares `saveSoon`'s single timer
     * on purpose: an edit made while a backed-off retry is pending should pull
     * the save forward to the usual second, not wait out the backoff.
     */
    saveLater(delay: number) {
        // Clear pending saves.
        clearTimeout(this.timer);

        // Initiate another.
        this.timer = setTimeout(() => this.persist(), delay);
    }

    /** Deletes the local database (usually on logout, for privacy), and removes any projects from memory. */
    async deleteLocal(holder: string | null = null) {
        // Forget everything that belongs to an account, at once: nothing of
        // the last person's may be on screen for the next. A project made
        // signed out belongs to nobody yet, so it stays for whoever signs in.
        for (const [id, history] of this.projectHistories)
            if (history.getCurrent().getOwner() !== null)
                this.projectHistories.delete(id);
        // Projects whose last save never reached the cloud exist nowhere else,
        // so they are set aside for `holder` rather than deleted.
        // One transaction, so a wipe interrupted by the page closing either
        // happened or did not: nothing is deleted without being set aside.
        if (!this.IndexedDBSupported) return;
        const local = this.localDB;
        await local.transaction(
            'rw',
            local.projects,
            local.dirty,
            local.setaside,
            async () => {
                const dirty = new Set(await local.getDirty(Domain.Projects));
                const plan = planWipe(
                    await local.projects.toArray(),
                    dirty,
                    holder,
                );
                if (holder !== null)
                    await local.setaside.bulkPut(
                        plan.setAside.map((project) => ({
                            id: project.id,
                            holder,
                            project,
                        })),
                    );
                await local.projects.bulkDelete(
                    [...plan.setAside, ...plan.deleted].map(
                        (project) => project.id,
                    ),
                );
                // What is kept still owes the cloud a save; nothing else does.
                const kept = new Set(plan.kept.map((project) => project.id));
                await local.dirty.bulkDelete(
                    [...dirty]
                        .filter((id) => !kept.has(id))
                        .map((id) => local.dirtyKey(Domain.Projects, id)),
                );
            },
        );
    }

    /**
     * Bring back the unsaved projects that were set aside for this person the
     * last time this device's local data was wiped, and send them.
     *
     * Called once the cloud's copies have arrived, because a set-aside project
     * can be weeks old: a shared laptop goes back in the cart. If the cloud's
     * copy is the later one, the work done since wins and what was set aside is
     * kept as a checkpoint; otherwise what was set aside is the latest there is.
     */
    async restoreSetAside(holder: string) {
        if (!this.IndexedDBSupported) return;
        const rows = await this.localDB.takeSetAside(holder);
        if (rows.length === 0) return;
        for (const { project } of await this.deserializeAll(rows)) {
            const history = this.projectHistories.get(project.getID());
            const current = history?.getCurrent();
            if (
                history !== undefined &&
                current !== undefined &&
                current.getTimestamp() > project.getTimestamp()
            ) {
                if (!sameCode(current, project))
                    history.edit(
                        current.withCheckpoint({
                            time: project.getTimestamp(),
                            sources: project.getSerializedSources(),
                        }),
                        true,
                    );
            } else
                this.track(
                    project,
                    true,
                    PersistenceType.Online,
                    false,
                    false,
                    { initial: true, dirty: true },
                );
        }
        this.saveSoon();
    }

    /** Attempt to parse a seralized project into a project. */
    async parseProject(data: unknown): Promise<Project | undefined> {
        // If the project data doesn't parse, then return nothing, since it's not valid.
        try {
            // The data may be a project of any version, so check that first,
            // then upgrade it.
            const stored =
                SerializedProjectUnknownVersionSchema.safeParse(data);
            if (!stored.success) throw stored.error;
            const serialized = upgradeProject(stored.data);
            // Now parse it with Zod, verifying it complies with the schema.
            const project = ProjectSchema.parse(serialized);
            // Now convert it to an in-memory project so we can manipulate it more easily.
            return await this.deserialize(project);
        } catch (_) {
            console.error(_);
            return undefined;
        }
    }
}

/** Whether two versions of a project have the same code in the same sources. */
function sameCode(a: Project, b: Project): boolean {
    const these = a.getSources();
    const those = b.getSources();
    return (
        these.length === those.length &&
        these.every((source, index) => {
            const other = those[index];
            return other !== undefined && source.isEqualTo(other);
        })
    );
}
