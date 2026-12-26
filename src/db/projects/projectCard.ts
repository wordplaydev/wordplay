import type { SerializedProject } from '#db/projects/ProjectSchemas.ts';

/**
 * A project's card: the little of it a list of projects shows, and the fields
 * that decide who may see it. A gallery's members used to receive every
 * project in it whole each time one was saved; a list reads cards instead.
 *
 * Imports nothing at runtime: the gallery database, on every page, writes cards.
 */
export const ProjectCardsCollection = 'projectcards';

export const ProjectCardVersion = 1;

/**
 * The fields a card copies from its project, in the order they are compared.
 * `functions/src/projectCard.ts` and the card rules in `firestore.rules` each
 * keep a copy, held to this one by `projectCardSync.test.ts`.
 */
export const ProjectCardFields = [
    'id',
    'name',
    'owner',
    'collaborators',
    'commenters',
    'viewers',
    'gallery',
    'restrictedGallery',
    'public',
    'listed',
    'archived',
    'flags',
    'remixOf',
    'preview',
    'description',
] as const;

/** The card fields a project stores itself; `description` is read from its code. */
type StoredField = Exclude<(typeof ProjectCardFields)[number], 'description'>;

/** How much of a description a card keeps: a tile shows one sentence of it. */
export const CardDescriptionLength = 300;

/**
 * The card fields that decide who may read it. The rules refuse a card whose
 * value for any of these differs from its project's, so a card can never show
 * a project to someone the project itself would not.
 */
export const ProjectCardAccessFields = [
    'owner',
    'collaborators',
    'commenters',
    'viewers',
    'gallery',
    'restrictedGallery',
    'public',
    'flags',
] as const;

/** What a card is derived from: a serialized project, or just these fields of one. */
export type ProjectCardSource = Pick<SerializedProject, StoredField> & {
    timestamp: number;
};

export type ProjectCard = Pick<SerializedProject, StoredField> & {
    v: typeof ProjectCardVersion;
    /** The opening prose of the program's documentation, or null with none. */
    description: string | null;
    /** The timestamp of the project this was derived from. */
    timestamp: number;
};

/**
 * The one derivation of a card. Nothing else builds one. `description` is the
 * first prose of the main source's documentation, which only parsed code can
 * say; `Project.getCard` supplies it.
 */
export function cardOf(
    project: ProjectCardSource,
    description: string | null,
): ProjectCard {
    const card: ProjectCard = {
        v: ProjectCardVersion,
        id: project.id,
        name: project.name,
        owner: project.owner,
        collaborators: project.collaborators,
        commenters: project.commenters,
        viewers: project.viewers,
        gallery: project.gallery,
        restrictedGallery: project.restrictedGallery,
        public: project.public,
        listed: project.listed,
        archived: project.archived,
        flags: { ...project.flags },
        remixOf: project.remixOf,
        description:
            description === null
                ? null
                : description.slice(0, CardDescriptionLength),
        timestamp: project.timestamp,
    };
    // Firestore refuses a literal `undefined`, so an unset preview is left out.
    if (project.preview !== undefined) card.preview = project.preview;
    return card;
}

/**
 * What the reader may be shown of a gallery, which decides the question the
 * query asks: a query is refused whole unless its constraints imply the read
 * rule, so each kind of reader has to ask only for what the rule would grant.
 */
export type GalleryAccess =
    /** A curator reads every project in the gallery. */
    | 'curator'
    /** Anyone else signed in reads the ones their owners have not restricted. */
    | 'member'
    /** A visitor who is not signed in reads only public projects. */
    | 'visitor';

/** What a reader may be shown of a gallery, from whether they curate it. */
export function accessTo(
    curators: readonly string[],
    uid: string | null,
): GalleryAccess {
    return uid === null
        ? 'visitor'
        : curators.includes(uid)
          ? 'curator'
          : 'member';
}
