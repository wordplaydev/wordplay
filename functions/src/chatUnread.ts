/**
 * How many of the conversations that list someone as unread they have not in
 * fact read.
 *
 * A reader's place is kept in their own `chatReads/{uid}` document, as the id
 * of the last message they saw in each conversation, so that reading does not
 * rewrite a document every participant listens to. `unread` on the chat is
 * only "everyone but whoever spoke last". This is the server's copy of the
 * rule in src/db/chats/chatReads.ts, whose test holds the two to one table.
 */

type Message = { id: string; time: number };

function isMessage(value: unknown): value is Message {
    return (
        typeof value === 'object' &&
        value !== null &&
        'id' in value &&
        typeof value.id === 'string' &&
        'time' in value &&
        typeof value.time === 'number'
    );
}

/** The last of the messages with the greatest time, whatever order they are
 *  stored in, which is the one a client's time-sorted list ends on. */
export function latestMessageID(messages: unknown): string | undefined {
    if (!Array.isArray(messages)) return undefined;
    let latest: Message | undefined = undefined;
    for (const message of messages)
        if (
            isMessage(message) &&
            (latest === undefined || message.time >= latest.time)
        )
            latest = message;
    return latest?.id;
}

/** `chats` are the conversations whose `unread` names the reader, by id;
 *  `reads` is the data of their `chatReads` document, if they have one. */
export function unreadCount(
    chats: { id: string; messages: unknown }[],
    reads: unknown,
): number {
    const read: unknown =
        typeof reads === 'object' && reads !== null && 'read' in reads
            ? reads.read
            : undefined;
    const markers = new Map<string, unknown>(
        typeof read === 'object' && read !== null ? Object.entries(read) : [],
    );
    let count = 0;
    for (const chat of chats) {
        const latest = latestMessageID(chat.messages);
        if (latest !== undefined && latest !== markers.get(chat.id)) count++;
    }
    return count;
}
