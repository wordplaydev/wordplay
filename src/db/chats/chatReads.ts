/**
 * Which conversations someone has read, kept apart from the conversations.
 *
 * Reading used to be written onto the chat: each reader took their own id off
 * its `unread` list, and every such write sent the whole conversation, every
 * message of it, to every participant again. In a class of thirty talking
 * about one how-to that was thirty writes and nine hundred deliveries a
 * message. A reader's place is now in a document of their own,
 * `chatReads/{uid}`, as the id of the last message they have seen in each
 * conversation, which nobody else is sent.
 *
 * `unread` stays on the chat, written with each message as everyone but its
 * sender, so a conversation read before this existed is still read.
 *
 * No imports, so it adds nothing to the pages that carry the chat database.
 */

export const ChatReadsCollection = 'chatReads';

type Message = { id: string; time: number };

/** The id of a conversation's latest message: the last of those with the
 *  greatest time, which is the last one the client's time-sorted list shows
 *  and, since it does not depend on stored order, the one the server finds. */
export function latestMessageID(
    messages: readonly Message[],
): string | undefined {
    let latest: Message | undefined = undefined;
    for (const message of messages)
        if (latest === undefined || message.time >= latest.time)
            latest = message;
    return latest?.id;
}

/**
 * Whether a conversation holds something this reader has not seen: it lists
 * them as unread, and its latest message is not the one they read up to.
 */
export function isUnread(
    listed: boolean,
    messages: readonly Message[],
    readUpTo: string | undefined,
): boolean {
    if (!listed) return false;
    const latest = latestMessageID(messages);
    return latest !== undefined && latest !== readUpTo;
}

/** The markers in a stored `chatReads` document, ignoring anything malformed. */
export function readMarkersOf(data: unknown): Map<string, string> {
    const markers = new Map<string, string>();
    if (typeof data !== 'object' || data === null || !('read' in data))
        return markers;
    const read: unknown = data.read;
    if (typeof read !== 'object' || read === null) return markers;
    for (const [chat, message] of Object.entries(read))
        if (typeof message === 'string') markers.set(chat, message);
    return markers;
}
