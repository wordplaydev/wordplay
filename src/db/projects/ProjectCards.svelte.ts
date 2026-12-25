import { firestore } from '#db/firebase.ts';
import { ModerationStateSchema } from '#db/projects/Moderation.ts';
import {
    ProjectCardsCollection,
    type GalleryAccess,
    type ProjectCard,
} from '#db/projects/projectCard.ts';
import { PreviewSchema } from '#db/projects/ProjectSchemas.ts';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    onSnapshot,
    query,
    where,
    type DocumentData,
    type QueryConstraint,
    type QuerySnapshot,
} from 'firebase/firestore';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { z } from 'zod';

/**
 * The cards of other people's projects, read only while something is showing
 * them.
 *
 * A gallery's members used to listen to every project in it for as long as
 * they were signed in, on every page: one student's save sent its code,
 * history and live-editing snapshot to the whole class. A list reads cards
 * instead, and listens only while it is on screen (`watch` is counted, and
 * the listener stops with its last watcher).
 *
 * Imported dynamically by the pages that list projects, so it is on no
 * page's import graph.
 */

/** A card as stored. One a curator or the server merged a field into, and
 *  nothing has completed yet, fails this and is treated as missing. */
const ProjectCardSchema = z.object({
    v: z.literal(1),
    id: z.string(),
    name: z.string(),
    owner: z.nullable(z.string()),
    collaborators: z.array(z.string()),
    commenters: z.array(z.string()),
    viewers: z.array(z.string()),
    gallery: z.nullable(z.string()),
    restrictedGallery: z.boolean(),
    public: z.boolean(),
    listed: z.boolean(),
    archived: z.boolean(),
    flags: ModerationStateSchema,
    remixOf: z.nullable(z.string()),
    preview: PreviewSchema.exactOptional(),
    // Cards written before they carried one have no description.
    description: z.nullable(z.string()).default(null),
    timestamp: z.number(),
});

export function parseCard(data: unknown): ProjectCard | undefined {
    const parsed = ProjectCardSchema.safeParse(data);
    return parsed.success ? parsed.data : undefined;
}

function constraintsFor(
    galleryID: string,
    access: GalleryAccess,
): QueryConstraint[] {
    const inGallery = where('gallery', '==', galleryID);
    return access === 'curator'
        ? [inGallery]
        : access === 'member'
          ? [inGallery, where('restrictedGallery', '==', false)]
          : [inGallery, where('public', '==', true)];
}

type Listener = {
    watchers: number;
    stop: () => void;
    /** The cards its last snapshot held. */
    ids: Set<string>;
};

export class ProjectCardsReader {
    /** Every card read, by project id. Reactive. */
    readonly cards = new SvelteMap<string, ProjectCard>();

    /** The galleries whose cards have arrived at least once, so a list can
     *  tell "none" from "not yet". Reactive. */
    readonly settled = new SvelteSet<string>();

    private readonly listeners = new Map<string, Listener>();

    /** Whose cards these are. Nothing read for one account is shown to the next. */
    private reader: string | null = null;

    /** Ids already asked for one at a time, found or not. */
    private readonly asked = new Map<
        string,
        Promise<ProjectCard | undefined>
    >();

    private as(uid: string | null) {
        if (uid === this.reader) return;
        this.reader = uid;
        for (const listener of this.listeners.values()) listener.stop();
        this.listeners.clear();
        this.cards.clear();
        this.settled.clear();
        this.asked.clear();
    }

    private take(snapshot: QuerySnapshot<DocumentData>): Set<string> {
        const ids = new Set<string>();
        for (const document of snapshot.docs) ids.add(document.id);
        // Only what this delivery changed is parsed; the rest is already held.
        for (const change of snapshot.docChanges()) {
            if (change.type === 'removed') continue;
            const card = parseCard(change.doc.data());
            if (card === undefined) this.cards.delete(change.doc.id);
            else this.cards.set(card.id, card);
        }
        return ids;
    }

    /**
     * Keep a gallery's cards current until the returned function is called.
     * Several lists may watch one gallery; they share a listener.
     */
    watch(
        galleryID: string,
        access: GalleryAccess,
        uid: string | null,
    ): () => void {
        this.as(uid);
        const db = firestore;
        if (db === undefined) return () => undefined;
        const key = `${access}:${galleryID}`;
        const existing = this.listeners.get(key);
        if (existing !== undefined) existing.watchers++;
        else {
            const listener: Listener = {
                watchers: 1,
                ids: new Set(),
                stop: onSnapshot(
                    query(
                        collection(db, ProjectCardsCollection),
                        ...constraintsFor(galleryID, access),
                    ),
                    (snapshot) => {
                        const ids = this.take(snapshot);
                        // A card that left the gallery, or was deleted, is no
                        // longer this list's to show.
                        for (const id of listener.ids)
                            if (!ids.has(id)) this.cards.delete(id);
                        listener.ids = ids;
                        this.settled.add(galleryID);
                    },
                    (error) => {
                        // Refused, most likely: a gallery this reader may not
                        // see. Nothing to list, and nothing to wait for.
                        console.error('project cards', galleryID, error);
                        this.settled.add(galleryID);
                    },
                ),
            };
            this.listeners.set(key, listener);
        }
        const reader = this.reader;
        let stopped = false;
        return () => {
            if (stopped || this.reader !== reader) return;
            stopped = true;
            const listener = this.listeners.get(key);
            if (listener === undefined || --listener.watchers > 0) return;
            listener.stop();
            this.listeners.delete(key);
        };
    }

    /** The cards held for a gallery. Reactive: read it where it is rendered. */
    inGallery(galleryID: string): ProjectCard[] {
        const found: ProjectCard[] = [];
        for (const card of this.cards.values())
            if (card.gallery === galleryID) found.push(card);
        return found;
    }

    /** A gallery's cards, read once, for a tile that shows a few of them. */
    async forGallery(
        galleryID: string,
        access: GalleryAccess,
        uid: string | null,
    ): Promise<ProjectCard[]> {
        this.as(uid);
        const db = firestore;
        if (db === undefined) return [];
        try {
            const snapshot = await getDocs(
                query(
                    collection(db, ProjectCardsCollection),
                    ...constraintsFor(galleryID, access),
                ),
            );
            if (this.reader !== uid) return [];
            this.take(snapshot);
            const cards: ProjectCard[] = [];
            for (const document of snapshot.docs) {
                const card = this.cards.get(document.id);
                if (card !== undefined) cards.push(card);
            }
            return cards;
        } catch (error) {
            console.error('project cards', galleryID, error);
            return [];
        }
    }

    /** One project's card, asked for once and remembered, found or not. */
    get(id: string, uid: string | null): Promise<ProjectCard | undefined> {
        this.as(uid);
        const held = this.cards.get(id);
        if (held !== undefined) return Promise.resolve(held);
        const asked = this.asked.get(id);
        if (asked !== undefined) return asked;
        const db = firestore;
        if (db === undefined) return Promise.resolve(undefined);
        const answer = getDoc(doc(db, ProjectCardsCollection, id)).then(
            (snapshot) => {
                const card = snapshot.exists()
                    ? parseCard(snapshot.data())
                    : undefined;
                if (card !== undefined && this.reader === uid)
                    this.cards.set(card.id, card);
                return card;
            },
            // Unreadable is the same answer as missing.
            () => undefined,
        );
        this.asked.set(id, answer);
        return answer;
    }
}

/** The one reader of cards, shared by every list on the page. */
export const ProjectCards = new ProjectCardsReader();
