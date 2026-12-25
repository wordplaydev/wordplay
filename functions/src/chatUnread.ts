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

import { newestMessage } from './chatMessages.js';

/** The newest message's id, which is the one a client's time-sorted list ends
 *  on. `latest` is the chat's own record of it, for messages kept as
 *  documents. */
export function latestMessageID(
    messages: unknown,
    latest?: unknown,
): string | undefined {
    return newestMessage(messages, latest)?.id;
}

/** `chats` are the conversations whose `unread` names the reader, by id;
 *  `reads` is the data of their `chatReads` document, if they have one. */
export function unreadCount(
    chats: { id: string; messages: unknown; latest?: unknown }[],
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
        const latest = latestMessageID(chat.messages, chat.latest);
        if (latest !== undefined && latest !== markers.get(chat.id)) count++;
    }
    return count;
}
