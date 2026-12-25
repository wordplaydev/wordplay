/**
 * A conversation's messages are moving from one array on the chat to a
 * document each, under `chats/{id}/messages`. Until every chat has been moved,
 * a message is in one place or the other, so whatever acts on one message
 * looks in the array first and then for its document.
 *
 * No imports, so the tests of what uses this run without the functions'
 * packages installed.
 */

/** The subcollection of a chat that holds a document per message. */
export const ChatMessages = 'messages';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reactions as a message's own document keeps them: each person's emoji, not
 * each emoji's people. A rule can confine a write to the writer's own key of a
 * map, and cannot confine it to their own entry of a list.
 */
export function reactionsByPerson(byEmoji: unknown): Record<string, string[]> {
    const byPerson: Record<string, string[]> = {};
    if (!isRecord(byEmoji)) return byPerson;
    for (const [emoji, people] of Object.entries(byEmoji))
        if (Array.isArray(people))
            for (const person of people)
                if (typeof person === 'string')
                    (byPerson[person] ??= []).push(emoji);
    return byPerson;
}

/** A message from a chat's array, as the document it becomes. */
export function messageDocument(
    message: Record<string, unknown>,
): Record<string, unknown> {
    const { reactions, ...rest } = message;
    const byPerson = reactionsByPerson(reactions);
    return Object.keys(byPerson).length === 0
        ? rest
        : { ...rest, reactions: byPerson };
}

/**
 * What a message's document has to gain from the array's copy before the
 * array is emptied, or nothing. Both copies can have been changed since one
 * was made from the other: a session on an earlier release withdraws and
 * reacts in the array. Words taken away in either stay away, and a reaction
 * made in either is kept; one removed in only one of them comes back, since
 * nothing says which copy is the later.
 */
export function reconciled(
    inArray: Record<string, unknown>,
    document: Record<string, unknown>,
): Record<string, unknown> | undefined {
    const changes: Record<string, unknown> = {};
    if (inArray.text === null && document.text !== null) changes.text = null;
    const mine = reactionsByPerson(inArray.reactions);
    const theirs = isRecord(document.reactions) ? document.reactions : {};
    const united: Record<string, unknown> = { ...theirs };
    let gained = false;
    for (const [person, emoji] of Object.entries(mine)) {
        const held: unknown = theirs[person];
        const had = Array.isArray(held) ? held : [];
        const added = emoji.filter((one) => !had.includes(one));
        if (added.length === 0) continue;
        united[person] = [...had, ...added];
        gained = true;
    }
    if (gained) changes.reactions = united;
    return Object.keys(changes).length === 0 ? undefined : changes;
}

type Dated = { id: string; time: number };

function isDated(value: unknown): value is Dated {
    return (
        isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.time === 'number'
    );
}

/**
 * The newest message of a conversation: the last of the array's with the
 * greatest time, whatever order they are stored in, or the one `latest` names
 * if that is as new. `latest` is written with each message kept as a
 * document, and a session on an earlier release still appends to the array,
 * so either may hold it.
 */
export function newestMessage(
    messages: unknown,
    latest: unknown,
): Dated | undefined {
    let newest: Dated | undefined = undefined;
    if (Array.isArray(messages))
        for (const message of messages)
            if (
                isDated(message) &&
                (newest === undefined || message.time >= newest.time)
            )
                newest = message;
    return isDated(latest) &&
        (newest === undefined || latest.time >= newest.time)
        ? { id: latest.id, time: latest.time }
        : newest;
}
