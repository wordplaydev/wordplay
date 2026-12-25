/**
 * The names a project's card is written by. Apart from projectCard.ts so that
 * a test outside functions/ can hold them to the client's, which it could not
 * through a module that needs the admin SDK.
 */
export const ProjectsCollection = 'projects';
export const ProjectCardsCollection = 'projectcards';

/**
 * The fields a card copies from its project. The server's copy of the list in
 * src/db/projects/projectCard.ts, held to it by projectCardSync.test.ts.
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
