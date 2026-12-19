import { createHash } from 'node:crypto';
import { isStringArray } from './shared/guards.js';

/**
 * A localization submission is claimed before any GitHub or model work, so the
 * same batch sent twice — a second tab, a retried request, a double press that
 * got past the client — opens one pull request, not several (#1586).
 * Pure so the root vitest project can test it.
 */

/** The Firestore collection holding claims; unreadable and unwritable by clients. */
export const SubmissionClaims = 'localizationsubmissions';

/** How long a finished submission answers an identical one with its pull request. */
export const DoneWindowMS = 60 * 60 * 1000;

/** How long an unfinished claim blocks an identical submission before it is taken as abandoned. */
export const PendingWindowMS = 10 * 60 * 1000;

export type SubmissionClaim = {
    at: number;
    prUrl?: string;
    /** Keys the pull request left out, so a repeat is told the same thing. */
    skipped?: string[];
};

export type ClaimDecision =
    | { kind: 'claim' }
    | { kind: 'done'; prUrl: string; skipped: string[] }
    | { kind: 'pending' };

/** Serialize a value with object keys sorted, so key order never changes the key. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (typeof value === 'object' && value !== null)
        return `{${Object.keys(value)
            .sort()
            .map(
                (k) =>
                    `${JSON.stringify(k)}:${canonical(Reflect.get(value, k))}`,
            )
            .join(',')}}`;
    return JSON.stringify(value) ?? 'null';
}

/** Identify a batch by who sent it, its locale, its edits, and its approvals. The description is
 *  left out: rewording it doesn't make the same edits a different submission. */
export function submissionKey(
    uid: string,
    locale: string,
    edits: Record<string, string | string[]>,
    reviews: Record<string, string> = {},
): string {
    return createHash('sha256')
        .update(canonical({ uid, locale, edits, reviews }))
        .digest('hex');
}

/** Read a stored claim defensively; anything malformed counts as no claim. */
export function readClaim(data: unknown): SubmissionClaim | undefined {
    if (typeof data !== 'object' || data === null) return undefined;
    const at: unknown = Reflect.get(data, 'at');
    const prUrl: unknown = Reflect.get(data, 'prUrl');
    if (typeof at !== 'number') return undefined;
    if (typeof prUrl !== 'string') return { at };
    const skipped: unknown = Reflect.get(data, 'skipped');
    return isStringArray(skipped) ? { at, prUrl, skipped } : { at, prUrl };
}

/** Decide what an incoming submission should do, given any existing claim. */
export function decideClaim(
    existing: SubmissionClaim | undefined,
    now: number,
): ClaimDecision {
    if (existing === undefined) return { kind: 'claim' };
    const age = now - existing.at;
    if (existing.prUrl !== undefined)
        return age < DoneWindowMS
            ? {
                  kind: 'done',
                  prUrl: existing.prUrl,
                  skipped: existing.skipped ?? [],
              }
            : { kind: 'claim' };
    return age < PendingWindowMS ? { kind: 'pending' } : { kind: 'claim' };
}
