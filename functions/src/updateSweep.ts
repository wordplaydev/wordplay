/**
 * The decisions of the update-log sweep, kept free of imports so the root test
 * run, which installs none of `functions/`'s packages, can hold them to tests.
 *
 * `projects/{id}/updates` holds the live-editing updates editors publish to
 * each other. The sweep walks every such document in the database in path
 * order, a page at a time, folding each project's updates into its saved
 * snapshot and deleting them. It replaced a pass that looked only at the first
 * hundred projects with collaborators, which never reached a solo project's
 * log, and every project open reads that log whole.
 */

/** How long an update is left alone. An update this young may belong to a
 *  session still open, whose own clean-up will take it when it closes. */
export const SettledMs = 10 * 60 * 1000;

/** A page of the walk. */
export const SweepPage = 1_000;

/** Deletes per transaction, under Firestore's 500-write limit with room for
 *  the project's own write. */
export const SweepChunk = 400;

/** One update document, as the sweep needs to know it. */
export type SweptUpdate = {
    /** Full path: `projects/{project}/updates/{update}`. */
    path: string;
    /** When its writer says it was sent, if it says. */
    sentAt: number | undefined;
};

/** The project an update's path belongs to, or undefined for a path that is
 *  not an update under a project (another collection named `updates`). */
export function projectOf(path: string): string | undefined {
    const parts = path.split('/');
    return parts.length === 4 &&
        parts[0] === 'projects' &&
        parts[2] === 'updates'
        ? parts[1]
        : undefined;
}

/**
 * Group a page of updates by project, keeping only projects every one of whose
 * updates in the page has settled. A project with a young update is left whole
 * for a later pass: compacting half a live session's log saves nothing.
 */
export function settledByProject(
    page: readonly SweptUpdate[],
    now: number,
): Map<string, string[]> {
    const groups = new Map<string, string[]>();
    const live = new Set<string>();
    for (const { path, sentAt } of page) {
        const project = projectOf(path);
        if (project === undefined) continue;
        // An update with no time on it predates the field, so it is old.
        if (sentAt !== undefined && now - sentAt < SettledMs) live.add(project);
        const group = groups.get(project);
        if (group === undefined) groups.set(project, [path]);
        else group.push(path);
    }
    for (const project of live) groups.delete(project);
    return groups;
}

/**
 * Where the walk resumes: after the last document of a full page, or from the
 * start once a short page says the end was reached. Stored between runs, so a
 * backlog larger than one run can hold is finished by the runs after it.
 */
export function nextCursor(
    page: readonly SweptUpdate[],
    pageSize: number,
): string | null {
    if (page.length < pageSize) return null;
    return page[page.length - 1]?.path ?? null;
}

/** Split a project's updates into transaction-sized pieces. */
export function chunked<T>(items: readonly T[], size: number): T[][] {
    const chunks: T[][] = [];
    const step = Math.max(1, Math.floor(size));
    for (let start = 0; start < items.length; start += step)
        chunks.push(items.slice(start, start + step));
    return chunks;
}
