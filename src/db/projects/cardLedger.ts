import {
    ProjectCardFields,
    type ProjectCard,
} from '#db/projects/projectCard.ts';

/**
 * When a save has to carry its project's card, and what a session's check of
 * an account's cards has to repair. Apart from projectCard.ts because only the
 * projects database asks, and that file is on every page's import graph.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A value's JSON with object keys in a fixed order, so equal values read equal. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
    if (isRecord(value))
        return `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
            .join()}}`;
    // A field that is not there is not the same as one that is null.
    return JSON.stringify(value) ?? 'absent';
}

/** The fields that follow the code as it is typed, and so may lag it. */
const SlowFields: readonly string[] = ['preview', 'description'];

/**
 * What a card says, leaving out when it was derived, and optionally the
 * fields that may lag. Taken of a document as stored as readily as of a
 * derived card, so a stored card that is missing a field never reads equal to
 * a whole one.
 */
export function cardSignature(card: unknown, slow = true): string {
    if (!isRecord(card)) return '';
    return ProjectCardFields.filter(
        (field) => slow || !SlowFields.includes(field),
    )
        .map((field) => canonical(card[field]))
        .join('|');
}

/** Whether a stored card says what a derived one does. */
export function sameCard(stored: unknown, card: ProjectCard): boolean {
    return cardSignature(stored) === cardSignature(card);
}

/** How long a card may lag a preview or description that is all that changed. */
export const PreviewCardHoldMs = 60_000;

/** What is known of the card the cloud holds for a project. */
export type SentCard = {
    /** Everything it says. */
    signature: string;
    /** Everything it says but its preview and description. */
    rest: string;
    /** When its preview and description were last sent. */
    previewAt: number;
};

/** What to remember of a card that was sent, or found in the cloud, at a time. */
export function sentCard(card: unknown, at: number): SentCard {
    return {
        signature: cardSignature(card),
        rest: cardSignature(card, false),
        previewAt: at,
    };
}

/**
 * Whether a save should carry the project's card: `send` when the card says
 * something new, `hold` when only an automatic preview or the description
 * changed and one was sent within the last minute, `none` when nothing
 * changed. A program whose output changes every second rewrites its preview
 * every second, a description changes with each word typed into it, and a
 * card is delivered to everyone looking at its gallery.
 */
export function cardWrite(
    sent: SentCard | undefined,
    card: ProjectCard,
    now: number,
): 'send' | 'hold' | 'none' {
    if (sent === undefined) return 'send';
    const signature = cardSignature(card);
    if (signature === sent.signature) return 'none';
    return cardSignature(card, false) === sent.rest &&
        card.preview?.mode !== 'manual' &&
        now - sent.previewAt < PreviewCardHoldMs
        ? 'hold'
        : 'send';
}

/**
 * What a session's check of an account's cards has to do: `write` the cards
 * that are missing or say something other than their project, `remove` the
 * ones this account owns whose project is gone, and note as `settled` the
 * cards that already agree. `unsettled` projects have a save on its way that
 * carries their card, so they are neither written nor removed here.
 */
export function planCardRepairs(
    cards: ProjectCard[],
    stored: ReadonlyMap<string, unknown>,
    uid: string,
    unsettled: ReadonlySet<string> = new Set(),
): { write: ProjectCard[]; remove: string[]; settled: Map<string, unknown> } {
    const write: ProjectCard[] = [];
    const settled = new Map<string, unknown>();
    const held = new Set<string>(unsettled);
    for (const card of cards) {
        held.add(card.id);
        const existing = stored.get(card.id);
        if (existing !== undefined && sameCard(existing, card))
            settled.set(card.id, existing);
        else write.push(card);
    }
    const remove: string[] = [];
    for (const [id, card] of stored)
        if (!held.has(id) && isRecord(card) && card['owner'] === uid)
            remove.push(id);
    return { write, remove, settled };
}
