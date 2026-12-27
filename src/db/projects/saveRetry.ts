/**
 * How long to wait before trying a cloud save round again.
 *
 * `persist()`'s connectivity branch says the next round retries the chunk it
 * gave up on, and for a long time nothing scheduled one: a commit that timed
 * out left the work local-only, with the footer reading "unsaved", until the
 * creator edited again, came back online, or signed in afresh. This is the
 * schedule that makes that comment true.
 *
 * Kept out of {@link ProjectsDatabase} and free of imports so it can be read
 * and tested on its own — the same reason `chunkWrites` lives beside it.
 */

/** First retry, far enough out that a stalled backend isn't hammered. */
export const FirstSaveRetryMs = 5_000;

/** Ceiling, so a session left offline settles into a slow poll rather than
 *  drifting to an interval that never comes back. */
export const MaxSaveRetryMs = 60_000;

/** `ceiling` scaled into its upper half by a roll, so the many devices that
 *  failed at one moment do not all come back at another. */
function spread(ceiling: number, random: () => number): number {
    const roll = random();
    const share = Number.isFinite(roll) ? Math.min(1, Math.max(0, roll)) : 1;
    return ceiling * (0.5 + share / 2);
}

/**
 * The delay before attempt `attempt` (0 is the first retry after a failed
 * round), doubling to the ceiling and then spread over its upper half. It had
 * no spread while a failure was one creator's connection; a backend that is
 * unreachable fails a whole school at once, and a fixed schedule has every
 * device try again in the same second.
 */
export default function nextSaveRetryDelay(
    attempt: number,
    random: () => number = Math.random,
): number {
    const steps =
        Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
    return spread(
        Math.min(FirstSaveRetryMs * Math.pow(2, steps), MaxSaveRetryMs),
        random,
    );
}

/** How long the saves waiting on a connection are spread over once it is
 *  back, since every device learns that at the same moment. */
export const ReconnectSpreadMs = 5_000;

/** The wait before sending what was held while the cloud was unreachable. */
export function reconnectDelay(random: () => number = Math.random): number {
    const roll = random();
    const share = Number.isFinite(roll) ? Math.min(1, Math.max(0, roll)) : 1;
    return SaveQuietMs + share * ReconnectSpreadMs;
}

/** The pause in typing that a save waits for. */
export const SaveQuietMs = 1_000;

/** The longest unsaved work waits for that pause. Someone typing without one
 *  would otherwise never reach the cloud, which is now the only way a solo
 *  editor's work leaves the device. */
export const MaxSaveWaitMs = 15_000;

/**
 * How long to wait before saving, given when the oldest unsaved request was
 * made: the usual pause, cut short so that request is never kept waiting
 * longer than {@link MaxSaveWaitMs}.
 */
export function nextSaveDelay(now: number, firstRequestedAt: number): number {
    const remaining = firstRequestedAt + MaxSaveWaitMs - now;
    if (!Number.isFinite(remaining)) return SaveQuietMs;
    return Math.max(0, Math.min(SaveQuietMs, remaining));
}

/** First retry of a failed live-editing publish. */
export const FirstPublishRetryMs = 1_000;

/** Ceiling for those retries. */
export const MaxPublishRetryMs = 30_000;

/**
 * The delay before retry `attempt` (0 is the first) of a failed live-editing
 * publish: doubling to a ceiling, then scaled into the upper half of itself.
 * Jittered, unlike saves, because every editor in a class fails at the same
 * moment and a fixed schedule has them all come back at once.
 */
export function nextPublishRetryDelay(
    attempt: number,
    random: () => number = Math.random,
): number {
    const steps =
        Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
    return spread(
        Math.min(FirstPublishRetryMs * Math.pow(2, steps), MaxPublishRetryMs),
        random,
    );
}
