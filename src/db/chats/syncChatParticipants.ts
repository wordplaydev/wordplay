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
 * Answers whether the server took the request; what the list became arrives
 * through the chat listener like any other change.
 */
export default async function syncChatParticipants(
    chat: string,
): Promise<boolean> {
    const functions = await getFunctionsInstance();
    if (functions === undefined) return false;
    const { httpsCallable } = await import('firebase/functions');
    const sync = httpsCallable<
        SyncChatParticipantsInputs,
        SyncChatParticipantsOutput
    >(functions, 'syncChatParticipants');
    try {
        const { data } = await sync({ chat });
        return data.error === undefined;
    } catch (error) {
        console.error(error);
        return false;
    }
}
