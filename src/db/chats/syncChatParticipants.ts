import { getFunctionsInstance } from '#db/firebase.ts';
import type {
    SyncChatParticipantsInputs,
    SyncChatParticipantsOutput,
} from 'shared-types';

/**
 * Ask the server to bring a conversation's participants in step with its
 * project or how-to. The list decides who may read the chat, so no client
 * writes it. Its own module, imported when a list is first found behind, so
 * the Firebase functions SDK stays off every page's import graph.
 *
 * Answers who the server says is in the conversation, or nothing if it did
 * not take the request; the chat itself arrives through its listener.
 */
export default async function syncChatParticipants(
    chat: string,
): Promise<string[] | undefined> {
    const functions = await getFunctionsInstance();
    if (functions === undefined) return undefined;
    const { httpsCallable } = await import('firebase/functions');
    const sync = httpsCallable<
        SyncChatParticipantsInputs,
        SyncChatParticipantsOutput
    >(functions, 'syncChatParticipants');
    try {
        const { data } = await sync({ chat });
        return data.error === undefined ? (data.participants ?? []) : undefined;
    } catch (error) {
        console.error(error);
        return undefined;
    }
}
