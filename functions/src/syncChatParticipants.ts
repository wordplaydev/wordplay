import { getFirestore } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type {
    SyncChatParticipantsInputs,
    SyncChatParticipantsOutput,
} from 'shared-types';
import { howToChatParticipants, repostGalleryOf } from './repostHowTo.js';
import { isRecord, isStringArray } from './shared/guards.js';

/**
 * Who is in a conversation is the server's to say.
 *
 * `participants` decides who may read a chat, and any participant could write
 * it: add a stranger to a class's conversation, or take everyone else out of
 * it. It was client-written because nothing on the server watches a project,
 * and a trigger on `projects/{id}` would run on every save of every project to
 * catch the rare one that changes who is on it. So a client still notices that
 * the list has fallen behind, but it asks, and the list is derived here from
 * the project or how-to and its gallery as the server reads them.
 */

/** Everyone in the conversation about a project: its owner, collaborators and
 *  commenters, and the curators of the gallery it is in. Viewers are not: they
 *  see the project, not what is said about it. The client's
 *  `ChatDatabase.getEligibleParticipants` states the same union. */
export function projectChatParticipants(
    project: Record<string, unknown>,
    galleryCurators: string[],
): string[] {
    const people = new Set<string>(galleryCurators);
    if (typeof project.owner === 'string') people.add(project.owner);
    for (const field of [project.collaborators, project.commenters])
        if (isStringArray(field)) for (const uid of field) people.add(uid);
    return [...people].sort();
}

/**
 * Whether to act on a request: only for someone who is in the conversation or
 * belongs in it, so nobody learns from the answer whether a subject exists.
 */
export function mayAsk(
    uid: string,
    current: string[],
    intended: string[],
): boolean {
    return current.includes(uid) || intended.includes(uid);
}

export function sameMembers(a: string[], b: string[]): boolean {
    const other = new Set(b);
    return new Set(a).size === other.size && a.every((uid) => other.has(uid));
}

export default async function syncChatParticipants(
    request: CallableRequest<SyncChatParticipantsInputs>,
): Promise<SyncChatParticipantsOutput> {
    const uid = request.auth?.uid;
    if (uid === undefined) return { error: 'unauthenticated' };
    const chatID = request.data?.chat;
    if (typeof chatID !== 'string' || chatID.length === 0)
        return { error: 'missing' };

    const db = getFirestore();
    const chatRef = db.collection('chats').doc(chatID);
    try {
        return await db.runTransaction(async (tx) => {
            const chat = (await tx.get(chatRef)).data();
            if (chat === undefined) return { error: 'missing' as const };
            const current = isStringArray(chat.participants)
                ? chat.participants
                : [];

            // A chat's id is its subject's id, and its type says which kind.
            const isHowTo = chat.type === 'howto';
            const subject = (
                await tx.get(
                    db.collection(isHowTo ? 'howtos' : 'projects').doc(chatID),
                )
            ).data();
            // A subject the cloud has not seen yet is its maker's alone, as
            // the create rule says; there is nothing to derive a list from.
            if (!isRecord(subject)) return { error: 'missing' as const };

            const galleryID = isHowTo ? subject.galleryId : subject.gallery;
            const gallery =
                typeof galleryID === 'string' && galleryID.length > 0
                    ? (
                          await tx.get(
                              db.collection('galleries').doc(galleryID),
                          )
                      ).data()
                    : undefined;

            const intended = isHowTo
                ? howToChatParticipants(
                      subject,
                      repostGalleryOf(gallery),
                      isStringArray(subject.repostReaders)
                          ? subject.repostReaders
                          : [],
                  )
                : projectChatParticipants(
                      subject,
                      repostGalleryOf(gallery)?.curators ?? [],
                  );

            if (!mayAsk(uid, current, intended))
                return { error: 'missing' as const };
            if (!sameMembers(current, intended))
                tx.update(chatRef, { participants: intended });
            return { participants: intended };
        });
    } catch (error) {
        console.error(
            'Could not bring a chat’s participants up to date',
            error,
        );
        return { error: 'failed' };
    }
}
