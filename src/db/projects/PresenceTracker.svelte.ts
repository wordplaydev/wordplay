import { isProxySession } from '#db/proxySession.ts';
import { Domain } from '#db/Domains.ts';
import { FirebaseError } from 'firebase/app';
import {
    collection,
    deleteDoc,
    doc,
    onSnapshot,
    setDoc,
    Timestamp,
    type Firestore,
    type Unsubscribe,
} from 'firebase/firestore';
import { SvelteMap } from 'svelte/reactivity';
import { MAX_CONCURRENT_EDITORS } from '#db/projects/Project.ts';

import {
    isPresenceStale,
    pickColorForClient,
    PRESENCE_EXPIRY_MS,
    PRESENCE_HEARTBEAT_MS,
    PRESENCE_STALE_MS,
    PRESENCE_SWEEP_MS,
    type PresencePayload,
    PresencePayloadSchema,
} from '#db/projects/ProjectPresence.ts';
import type { RemoteCaret } from '#db/projects/caretEncoding.ts';

/** Throttle for caret-position publishes: twice a second follows someone's
 *  caret closely enough to read, at under a third of the writes 150ms cost. */
export const PUBLISH_THROTTLE_MS = 500;

/**
 * Subscribes to `projects/{projectID}/presence/{clientID}` and exposes
 * remote peers as a reactive Svelte map. Publishes this device's own
 * presence (heartbeat + caret position) on a throttle.
 *
 * Enforces the *concurrent-editor cap* (Project.MAX_CONCURRENT_EDITORS):
 * if the local user tries to start editing while N peers are already in
 * the presence map and we haven't claimed a slot yet, our own publish is
 * suppressed and `isAtCap` becomes true. ProjectsDatabase reads this
 * flag and pauses the CRDT provider so the would-be 5th editor's local
 * edits don't escape into the shared document until a slot opens.
 *
 * Lifecycle: view-driven. One tracker per project being actively
 * viewed in ProjectView, instantiated by
 * ProjectsDatabase.activateCRDT on mount and torn down by
 * deactivateCRDT on unmount. We activate even for solo projects so
 * the same user editing on two devices can see each other's caret;
 * solo projects with no actual remote peers simply produce an empty
 * map and the UI layer suppresses presence chrome.
 */
export class PresenceTracker {
    /** Live map of remote peers keyed by their clientID. Reactive — bind
     *  to it directly from Svelte components. */
    readonly peers: SvelteMap<string, PresencePayload> = new SvelteMap();

    /** True while the local user is being denied a presence slot because
     *  the concurrent-editor cap is already reached. Reactive — bind from
     *  Svelte components to show a "waiting" banner. */
    isAtCap: boolean = $state(false);

    /** True once we've successfully claimed a presence slot. Once true,
     *  subsequent heartbeats no longer re-check the cap (we keep the slot
     *  until we explicitly leave). */
    private claimedSlot = false;

    /** Optional callback fired whenever the cap state flips. ProjectsDatabase
     *  uses this to pause/resume the CRDT publisher in sync with our own
     *  slot status. */
    onCapChange: ((atCap: boolean) => void) | undefined = undefined;

    /** Fired when the first peer arrives or the last one leaves.
     *  ProjectsDatabase uses it to publish edits only while someone is there
     *  to receive them. */
    onAudienceChange: ((present: boolean) => void) | undefined = undefined;
    private hadAudience = false;

    /** When this device last published, to know on returning to a hidden tab
     *  whether peers have stopped counting it. */
    private lastPublished = 0;

    private readonly db: Firestore;
    private readonly projectID: string;
    /** Per-tab session identifier — readable from components that need
     *  to include the local clientID in their unique-color assignment
     *  (see {@link assignDistinctColors}). */
    readonly clientID: string;
    /**
     * A getter, not a value snapshot. Firebase Auth's IndexedDB state
     * hydrates asynchronously: depending on browser timing, this
     * tracker may be constructed during the brief window before
     * `onAuthStateChanged` fires and `Database.user` is populated. If
     * we captured userID at construction we'd permanently see `null`
     * and the publish guard below would skip every heartbeat forever.
     * Reading it through the getter on each publish picks up the
     * signed-in user as soon as auth settles.
     */
    private readonly getUserID: () => string | null;

    private subUnsub: Unsubscribe | undefined = undefined;
    private heartbeatTimer: ReturnType<typeof setInterval> | undefined =
        undefined;
    private staleTimer: ReturnType<typeof setInterval> | undefined = undefined;
    private publishTimer: ReturnType<typeof setTimeout> | undefined = undefined;

    /** Retries of the first publish. Sign-in often settles a moment after a
     *  project opens, and with the heartbeat at half a minute an editor who
     *  missed that first write was invisible to a collaborator for as long. */
    private arrivalTimer: ReturnType<typeof setTimeout> | undefined = undefined;
    private arrivalAttempts = 0;

    private currentSourceIndex = -1;
    private currentCaret: RemoteCaret = null;
    private stopped = false;

    /** Latched on a permission-denied publish: the rule will say no for
     *  every subsequent attempt this session, and without the latch the
     *  heartbeat retried the denied write every few seconds for as long
     *  as the project stayed open. Transient errors do NOT latch — the
     *  next heartbeat retries them. Mirrors YjsFirestoreProvider's
     *  writeForbidden. */
    private writeForbidden = false;

    constructor(
        db: Firestore,
        projectID: string,
        clientID: string,
        getUserID: () => string | null,
    ) {
        // A read-only session looking at somebody else's Wordplay (#1313) must
        // not appear in it. A presence document is readable by everyone who can
        // read the project, so publishing one would show the proxy to that
        // creator's collaborators as a live editor — and would consume one of
        // the concurrent-editor slots, which can pause a real collaborator's
        // own editing. The subscription still runs, so the proxy sees the
        // people who are genuinely there; only publishing stops.
        this.writeForbidden = isProxySession();
        this.db = db;
        this.projectID = projectID;
        this.clientID = clientID;
        this.getUserID = getUserID;
        this.attach();
    }

    private attach(): void {
        // Subscribe to all peers in this project's presence subcollection.
        this.subUnsub = onSnapshot(
            collection(this.db, Domain.Projects, this.projectID, 'presence'),
            (snapshot) => {
                for (const change of snapshot.docChanges()) {
                    const id = change.doc.id;
                    if (id === this.clientID) continue; // ignore self
                    if (change.type === 'removed') {
                        this.peers.delete(id);
                    } else {
                        const peer = PresencePayloadSchema.safeParse(
                            change.doc.data(),
                        );
                        if (peer.success) this.peers.set(id, peer.data);
                        else this.peers.delete(id);
                    }
                }
                // Snapshot changes can open or close a slot for us.
                this.reconsiderSlot();
                this.reconsiderAudience();
            },
            (err) => {
                // The SDK terminates an errored listener either way; a
                // permission denial is the server answering (not an app
                // fault), so warn rather than error and stay quiet.
                if (
                    err instanceof FirebaseError &&
                    err.code === 'permission-denied'
                )
                    console.warn(
                        'PresenceTracker: presence read denied by Firestore rules; peer presence unavailable for this session.',
                    );
                else console.error('PresenceTracker snapshot error', err);
            },
        );

        // Heartbeat: re-publish so peers know we're still here, and also
        // re-try to claim a slot if we're currently waiting at the cap.
        // Not from a hidden tab: nobody is editing there, and a classroom's
        // worth of background tabs was most of the heartbeats.
        this.heartbeatTimer = setInterval(() => {
            if (!this.isHidden()) void this.publishNow();
        }, PRESENCE_HEARTBEAT_MS);
        if (typeof document !== 'undefined')
            document.addEventListener('visibilitychange', this.onVisibility);

        // Stale sweep: drop peers from the local map when their lastSeen
        // is too old (server-side TTL is in Stage 5).
        this.staleTimer = setInterval(() => {
            const now = Date.now();
            let changed = false;
            for (const [id, payload] of this.peers) {
                if (isPresenceStale(payload, now)) {
                    this.peers.delete(id);
                    changed = true;
                }
            }
            if (changed) {
                this.reconsiderSlot();
                this.reconsiderAudience();
            }
        }, PRESENCE_SWEEP_MS);

        // Publish our initial presence immediately.
        void this.publishNow();
    }

    /** Update what we're advertising for the local user's caret. The
     *  caret is passed in already encoded by the caller — the tracker
     *  treats it as opaque transport since only the editor (which has
     *  the Y.Text needed for the encoding) can produce one. Throttled. */
    updateCaret(sourceIndex: number, caret: RemoteCaret): void {
        if (this.writeForbidden) return;
        this.currentSourceIndex = sourceIndex;
        this.currentCaret = caret;
        // A caret is shown to peers; with none, the next heartbeat or the
        // first peer's arrival carries wherever it is by then.
        if (this.peers.size === 0) return;
        if (this.publishTimer !== undefined) return;
        this.publishTimer = setTimeout(() => {
            this.publishTimer = undefined;
            void this.publishNow();
        }, PUBLISH_THROTTLE_MS);
    }

    /** Force-publish without waiting for the throttle. Used at activation,
     *  from the heartbeat, and whenever a peer drops (which may open a slot
     *  for us). */
    private async publishNow(): Promise<void> {
        if (this.stopped || this.writeForbidden) return;

        // Anonymous users don't publish presence — they can still subscribe
        // and see who's editing, but won't appear in others' peer lists.
        // Matches the design call: "Require sign-in to coedit". Reading
        // through the getter (not a cached value) catches the case where
        // auth hydrates slightly after this tracker was constructed.
        const userID = this.getUserID();
        if (userID === null) {
            this.retryArrival();
            return;
        }

        // Live-presence cap: if we haven't yet claimed a slot and there are
        // already MAX-1 other peers (so adding us would exceed the cap),
        // refuse to publish. The next heartbeat or peer-drop will re-check.
        if (!this.claimedSlot && this.peers.size >= MAX_CONCURRENT_EDITORS) {
            this.setAtCap(true);
            return;
        }

        const payload: PresencePayload = {
            clientID: this.clientID,
            userID,
            sourceIndex: this.currentSourceIndex,
            caret: this.currentCaret,
            color: pickColorForClient(this.clientID),
            lastSeen: Date.now(),
        };
        this.lastPublished = payload.lastSeen;
        try {
            await setDoc(
                doc(
                    this.db,
                    Domain.Projects,
                    this.projectID,
                    'presence',
                    this.clientID,
                ),
                // `expires` is for Firestore's time-to-live policy alone, which
                // needs a timestamp; readers ignore it.
                {
                    ...payload,
                    expires: Timestamp.fromMillis(
                        payload.lastSeen + PRESENCE_EXPIRY_MS,
                    ),
                },
            );
            this.claimedSlot = true;
            this.setAtCap(false);
        } catch (err) {
            if (
                err instanceof FirebaseError &&
                err.code === 'permission-denied'
            ) {
                // Terminal: stop the heartbeat and any pending throttled
                // publish; the subscription stays up so we still see peers.
                this.writeForbidden = true;
                if (this.heartbeatTimer !== undefined) {
                    clearInterval(this.heartbeatTimer);
                    this.heartbeatTimer = undefined;
                }
                if (this.publishTimer !== undefined) {
                    clearTimeout(this.publishTimer);
                    this.publishTimer = undefined;
                }
                console.warn(
                    'PresenceTracker: presence write denied by Firestore rules; this session will not appear present to peers.',
                );
            } else {
                console.error('PresenceTracker publish failed', err);
                this.retryArrival();
            }
        }
    }

    /** Try the first publish again soon: after one, two, four, eight and
     *  sixteen seconds, and then leave it to the heartbeat. */
    private retryArrival(): void {
        if (this.stopped || this.claimedSlot || this.writeForbidden) return;
        if (this.arrivalTimer !== undefined || this.arrivalAttempts >= 5)
            return;
        const delay = 1_000 * Math.pow(2, this.arrivalAttempts++);
        this.arrivalTimer = setTimeout(() => {
            this.arrivalTimer = undefined;
            if (!this.isHidden()) void this.publishNow();
        }, delay);
    }

    /** Re-check the cap when peers change. If we were waiting and a peer
     *  has dropped, try to claim a slot now. */
    private reconsiderSlot(): void {
        if (this.stopped) return;
        if (this.claimedSlot) return;
        if (this.peers.size < MAX_CONCURRENT_EDITORS) {
            void this.publishNow();
        }
    }

    /** Tell the owner when the first peer arrives or the last leaves, and show
     *  a newcomer where this device's caret is. */
    private reconsiderAudience(): void {
        const present = this.peers.size > 0;
        if (present === this.hadAudience) return;
        this.hadAudience = present;
        if (this.onAudienceChange !== undefined) this.onAudienceChange(present);
        if (present && this.claimedSlot && !this.isHidden())
            void this.publishNow();
    }

    private isHidden(): boolean {
        return (
            typeof document !== 'undefined' &&
            document.visibilityState === 'hidden'
        );
    }

    /** Coming back to a tab: say so at once. If it was away long enough for
     *  peers to stop counting it, its slot is no longer its own to assume. */
    private readonly onVisibility = (): void => {
        if (this.stopped || this.isHidden()) return;
        if (Date.now() - this.lastPublished > PRESENCE_STALE_MS)
            this.claimedSlot = false;
        void this.publishNow();
    };

    private setAtCap(value: boolean): void {
        if (this.isAtCap === value) return;
        this.isAtCap = value;
        if (this.onCapChange !== undefined) this.onCapChange(value);
    }

    /** Stop publishing, unsubscribe, and delete our presence doc. */
    async stop(): Promise<void> {
        if (this.stopped) return;
        this.stopped = true;
        if (this.heartbeatTimer !== undefined) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = undefined;
        }
        if (this.staleTimer !== undefined) {
            clearInterval(this.staleTimer);
            this.staleTimer = undefined;
        }
        if (this.publishTimer !== undefined) {
            clearTimeout(this.publishTimer);
            this.publishTimer = undefined;
        }
        if (this.arrivalTimer !== undefined) {
            clearTimeout(this.arrivalTimer);
            this.arrivalTimer = undefined;
        }
        if (this.subUnsub !== undefined) {
            this.subUnsub();
            this.subUnsub = undefined;
        }
        if (typeof document !== 'undefined')
            document.removeEventListener('visibilitychange', this.onVisibility);
        // Only delete our presence doc if we actually claimed a slot — if
        // we were waiting at the cap we never wrote one.
        if (this.claimedSlot) {
            try {
                await deleteDoc(
                    doc(
                        this.db,
                        Domain.Projects,
                        this.projectID,
                        'presence',
                        this.clientID,
                    ),
                );
            } catch {
                // Best-effort cleanup; stale-sweep on peers will catch us.
            }
        }
        this.peers.clear();
        this.claimedSlot = false;
        this.setAtCap(false);
    }
}
