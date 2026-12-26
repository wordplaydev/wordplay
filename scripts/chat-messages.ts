/**
 * Move each conversation's messages from the array on its chat to a document
 * each, under `chats/{id}/messages`, or with `--check` only count what is left
 * to move.
 *
 * A chat held every message in one array, so each message sent the whole
 * conversation to every participant again, and a conversation stopped taking
 * messages at the size of a document. New messages are written as documents;
 * this moves the ones written before.
 *
 * Three ways to run it:
 *   --check   Count the chats and messages still in arrays. Writes nothing.
 *   (none)    Copy each array's messages to documents, leaving the array. Safe
 *             at any time: a client that reads both keeps the document where
 *             an id is in both. A message that already has a document is left
 *             as it is, since the document may have changed since.
 *   --empty   Copy, bring each document up to date with what its array copy
 *             says was withdrawn or reacted to since, then empty the array and
 *             record the newest message on the chat. A chat whose array holds
 *             something that cannot become a document is left alone. ONLY once the release whose clients read the documents is
 *             live: a client that reads only the array shows an emptied
 *             conversation as having nothing in it.
 *
 * A session still running an earlier release goes on appending to the array,
 * so run it again later; it only ever moves what is there.
 *
 * Run it with a service key in the repo root, like claims.js:
 *   npx tsx scripts/chat-messages.ts [dev|prod] [--check|--empty]
 *
 * Or against the emulator:
 *   firebase emulators:exec "npx tsx scripts/chat-messages.ts emulator --check" \
 *     --project=demo-wordplay
 */
import { cert, initializeApp } from 'firebase-admin/app';
import {
    FieldPath,
    getFirestore,
    type DocumentReference,
    type Query,
    type QueryDocumentSnapshot,
    type QuerySnapshot,
} from 'firebase-admin/firestore';
import { readFileSync } from 'fs';
import {
    ChatMessages,
    messageDocument,
    newestMessage,
    reconciled,
} from '../functions/src/chatMessages';
import { isRecord } from '#util/guards.ts';

const project = process.argv[2];
const check = process.argv.includes('--check');
const empty = process.argv.includes('--empty');
if (
    (project !== 'dev' && project !== 'prod' && project !== 'emulator') ||
    (check && empty)
) {
    console.log(
        'usage: npx tsx scripts/chat-messages.ts [dev|prod|emulator] [--check|--empty]',
    );
    process.exit(1);
}

if (project === 'emulator') {
    if (process.env.FIRESTORE_EMULATOR_HOST === undefined) {
        console.log(
            'Run this inside `firebase emulators:exec` so the emulator hosts are set.',
        );
        process.exit(1);
    }
    initializeApp({ projectId: 'demo-wordplay' });
} else {
    const serviceKeyPath = `wordplay-${project}-service-key.json`;
    let serviceAccount: object;
    try {
        serviceAccount = JSON.parse(readFileSync(serviceKeyPath, 'utf8'));
    } catch (error) {
        console.log(`Couldn't read service key at ${serviceKeyPath}: ${error}`);
        process.exit(1);
    }
    initializeApp({ credential: cert(serviceAccount) });
}

const db = getFirestore();
const chats = db.collection('chats');

/** Chats read a page, and messages written a batch, at a time. */
const PageSize = 100;
const BatchSize = 400;

/** Every chat, a page at a time, by id. */
async function* pages(): AsyncGenerator<QueryDocumentSnapshot[]> {
    let after: string | undefined = undefined;
    for (;;) {
        const ordered: Query = chats
            .orderBy(FieldPath.documentId())
            .limit(PageSize);
        const page: QuerySnapshot = await (
            after === undefined ? ordered : ordered.startAfter(after)
        ).get();
        if (page.empty) return;
        after = page.docs[page.docs.length - 1]?.id;
        yield page.docs;
    }
}

type Stored = { id: string } & Record<string, unknown>;

/** The messages of a chat's array that can become documents. */
function arrayOf(data: unknown): Stored[] {
    const messages: unknown = isRecord(data) ? data.messages : undefined;
    return Array.isArray(messages)
        ? messages.filter(
              (message): message is Stored =>
                  isRecord(message) && typeof message.id === 'string',
          )
        : [];
}

/** How many entries a chat's array holds, whatever they are. */
function held(data: unknown): number {
    const messages: unknown = isRecord(data) ? data.messages : undefined;
    return Array.isArray(messages) ? messages.length : 0;
}

/** Write a document for each message that has none. Answers how many. */
async function copy(chat: DocumentReference, messages: Stored[]) {
    let written = 0;
    for (let start = 0; start < messages.length; start += BatchSize) {
        const slice = messages.slice(start, start + BatchSize);
        const refs = slice.map((message) =>
            chat.collection(ChatMessages).doc(message.id),
        );
        const existing = new Set(
            (await db.getAll(...refs))
                .filter((doc) => doc.exists)
                .map((doc) => doc.id),
        );
        const batch = db.batch();
        for (const message of slice)
            if (!existing.has(message.id)) {
                batch.set(
                    chat.collection(ChatMessages).doc(message.id),
                    messageDocument(message),
                );
                written++;
            }
        await batch.commit();
    }
    return written;
}

let seen = 0;
let holding = 0;
let inArrays = 0;
let copied = 0;
let emptied = 0;
const skipped: string[] = [];

for await (const page of pages()) {
    for (const chat of page) {
        seen++;
        const messages = arrayOf(chat.data());
        if (messages.length === 0 && held(chat.data()) === 0) continue;
        holding++;
        inArrays += messages.length;
        if (check) continue;

        copied += await copy(chat.ref, messages);
        if (!empty) continue;

        // Emptied only if the array is still what was copied: a message sent
        // meanwhile by a session on an earlier release is left for the next
        // run, not lost.
        const done = await db.runTransaction(async (transaction) => {
            const current = await transaction.get(chat.ref);
            const now = arrayOf(current.data());
            const known = new Set(messages.map((message) => message.id));
            if (now.some((message) => !known.has(message.id))) return false;
            // An entry with no id has no document, and emptying would delete it.
            if (now.length !== held(current.data())) return false;
            // The array's copy may have been withdrawn or reacted to since its
            // document was written, by a session on an earlier release.
            const refs = now.map((message) =>
                chat.ref.collection(ChatMessages).doc(message.id),
            );
            const documents =
                refs.length === 0 ? [] : await transaction.getAll(...refs);
            for (const [index, document] of documents.entries()) {
                const inArray = now[index];
                const data = document.data();
                // Every message was copied above, so one without a document
                // was deleted since, and the chat is going with it.
                if (inArray === undefined || data === undefined) return false;
                const changes = reconciled(inArray, data);
                if (changes !== undefined)
                    transaction.update(document.ref, changes);
            }
            const newest = newestMessage(now, current.get('latest'));
            const sender = now.find((message) => message.id === newest?.id);
            transaction.update(chat.ref, {
                messages: [],
                // Left as it is when the chat already names one as new.
                ...(newest !== undefined && typeof sender?.creator === 'string'
                    ? {
                          latest: {
                              id: newest.id,
                              time: newest.time,
                              creator: sender.creator,
                          },
                      }
                    : {}),
            });
            return true;
        });
        if (done) emptied++;
        else skipped.push(chat.id);
    }
}

console.log(
    `${seen} chats; ${holding} hold ${inArrays} messages in their arrays.` +
        (check
            ? ''
            : ` Wrote ${copied} message documents` +
              (empty ? ` and emptied ${emptied} arrays.` : '.')),
);
if (skipped.length > 0)
    console.log(
        `${skipped.length} gained a message while being moved, or hold one with no id, and were left: ${skipped.join(', ')}`,
    );
// A check that finds something left is a failure, as an audit.
if (check && holding > 0) process.exit(1);
