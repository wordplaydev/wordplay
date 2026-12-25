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
] as const;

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

type CardField = (typeof ProjectCardFields)[number];

/** What a card is derived from: a serialized project, or just these fields of one. */
export type ProjectCardSource = Pick<SerializedProject, CardField> & {
    timestamp: number;
};

export type ProjectCard = Pick<SerializedProject, CardField> & {
    v: typeof ProjectCardVersion;
    /** The timestamp of the project this was derived from. */
    timestamp: number;
};

/** The one derivation of a card. Nothing else builds one. */
export function cardOf(project: ProjectCardSource): ProjectCard {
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
        timestamp: project.timestamp,
    };
    // Firestore refuses a literal `undefined`, so an unset preview is left out.
    if (project.preview !== undefined) card.preview = project.preview;
    return card;
}
