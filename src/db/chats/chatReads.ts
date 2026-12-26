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

/**
 * The id of a conversation's latest message: the last of those held with the
 * greatest time, which is the last one the client's time-sorted list shows
 * and, since it does not depend on stored order, the one the server finds; or
 * the one the chat's `latest` names, if that is as new. A message kept as a
 * document of its own is named there, and is held only by a session that has
 * the conversation open.
 */
export function latestMessageID(
    messages: readonly Message[],
    latest?: Message,
): string | undefined {
    let newest: Message | undefined = undefined;
    for (const message of messages)
        if (newest === undefined || message.time >= newest.time)
            newest = message;
    return latest !== undefined &&
        (newest === undefined || latest.time >= newest.time)
        ? latest.id
        : newest?.id;
}

/**
 * Whether a conversation holds something this reader has not seen: it lists
 * them as unread, and its latest message is not the one they read up to.
 */
export function isUnread(
    listed: boolean,
    messages: readonly Message[],
    readUpTo: string | undefined,
    latest?: Message,
): boolean {
    if (!listed) return false;
    const newest = latestMessageID(messages, latest);
    return newest !== undefined && newest !== readUpTo;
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
