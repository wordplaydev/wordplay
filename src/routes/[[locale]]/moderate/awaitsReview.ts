import { Flags } from '#db/projects/Moderation.ts';

/**
 * Whether a stored project is still one the projects queue would hand out:
 * public, with a flag nobody has decided.
 *
 * Asked of a project that was read a few reviews ago, since another moderator
 * may have decided it since, and a second decision can be a second warning.
 */
export function awaitsReview(data: unknown): boolean {
    if (typeof data !== 'object' || data === null) return false;
    if (!('public' in data) || data.public !== true) return false;
    if (!('flags' in data)) return false;
    const flags = data.flags;
    if (typeof flags !== 'object' || flags === null) return false;
    const decided: Record<string, unknown> = { ...flags };
    return Object.keys(Flags).some((flag) => decided[flag] === null);
}
