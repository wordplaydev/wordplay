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

/** Who a stamp written by the server says wrote it. */
export const ServerWriter = 'server';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/**
 * What a server change to a project has to carry to be kept. A device merges
 * each field by its stamp and keeps its own on a tie, so a change with no
 * stamp was dropped by every device holding the project, and the owner's next
 * save undid it: a project a moderator took down went public again. `data` is
 * the project as last read. One from before stamps is merged by `timestamp`.
 */
export function serverStamps(
    change: Record<string, unknown>,
    data: Record<string, unknown> | undefined,
    now: number,
): Record<string, unknown> {
    const held = data?.['timestamp'];
    const stamps = data?.['stamps'];
    const lamport = isRecord(stamps) ? stamps['lamport'] : undefined;
    const carried: Record<string, unknown> = {
        // Later than the copy it changes, whatever clock wrote that one.
        timestamp: typeof held === 'number' ? Math.max(now, held + 1) : now,
    };
    if (typeof lamport !== 'number') return carried;
    carried['stamps.lamport'] = lamport + 1;
    for (const field of Object.keys(change))
        carried[`stamps.fields.${field}`] = { c: lamport + 1, w: ServerWriter };
    return carried;
}
