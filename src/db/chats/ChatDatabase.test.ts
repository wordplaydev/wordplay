import { isRecord } from '#util/guards.ts';
import { must } from '#util/nullable.ts';
import { FirebaseError } from 'firebase/app';
import type { DocumentData, QuerySnapshot } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    SerializedChat,
    SerializedChatUnknownVersion,
    SerializedMessage,
} from './ChatDatabase.svelte';

/** A recorded write's fields, checked rather than asserted. */
function fieldsOf(data: unknown): Record<string, unknown> {
    if (!isRecord(data)) throw new Error('a write with no fields');
    return data;
}

/** The elements an arrayUnion/arrayRemove field operation carries. */
function opElements(operation: unknown): unknown[] {
    if (!isRecord(operation) || !Array.isArray(operation.elements))
        throw new Error('not an array field operation');
    return operation.elements;
}

/** Whether a value a write carried is one of the chat's messages. Shallow, but
 *  enough to tell a message from whatever else a broken write would queue. */
function isMessage(value: unknown): value is SerializedMessage {
    return (
        isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.creator === 'string'
    );
}

/** The messages a write carried, checked rather than asserted. */
function messagesOf(value: unknown): SerializedMessage[] {
    if (!Array.isArray(value) || !value.every(isMessage))
        throw new Error('not a list of messages');
    return value;
}

/** A query snapshot with only the part the chat database reads. */
function fakeQuerySnapshot(snapshot: {
    docs: { ref: unknown }[];
}): QuerySnapshot<DocumentData> {
    // @ts-expect-error Only the part the database reads.
    return snapshot;
}

type Op = {
    kind: 'set' | 'update' | 'delete';
    ref: unknown;
    data?: unknown;
};
let lastTransactionOps: Op[] = [];
let transactionReadSnap: { exists: () => boolean; data: () => unknown } = {
    exists: () => false,
    data: () => ({}),
};
/** What `getDoc` answers, swapped per test the way `transactionReadSnap` is:
 *  the replay reads a chat to tell "never created" from "not allowed", and a
 *  read that throws has to mean "don't know". A module-level variable rather
 *  than `mockResolvedValueOnce`, because a `DocumentSnapshot`'s `exists` is a
 *  type predicate that a plain stub can't satisfy. */
let chatDocRead: { exists: () => boolean; data?: () => unknown } | Error = {
    exists: () => false,
};

/** The writes of each batch the database committed or tried to. */
let batches: Op[][] = [];
/** What committing a batch does, so a test can have one fail. */
const batchCommit = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('firebase/firestore', () => ({
    arrayUnion: vi.fn((...elements: unknown[]) => ({
        _op: 'arrayUnion',
        elements,
    })),
    arrayRemove: vi.fn((...elements: unknown[]) => ({
        _op: 'arrayRemove',
        elements,
    })),
    // `collection` and `doc` model real paths rather than returning undefined.
    // The stub they replace is why nothing caught a document-id range query
    // whose bounds were the same string, and so matched nothing, ever.
    collection: vi.fn((_firestore: unknown, ...segments: string[]) => ({
        _path: segments.join('/'),
    })),
    // Both call shapes: doc(firestore, 'chats', id) and doc(collectionRef, id).
    doc: vi.fn((parent: unknown, ...rest: string[]) => {
        const path =
            typeof parent === 'object' &&
            parent !== null &&
            '_path' in parent &&
            typeof parent._path === 'string'
                ? [parent._path, ...rest]
                : rest;
        return {
            _ref: {
                collection: path.slice(0, -1).join('/'),
                id: path[path.length - 1],
            },
        };
    }),
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    deleteField: vi.fn(() => ({ _op: 'deleteField' })),
    getDocs: vi.fn(async () => ({ docs: [] })),
    runTransaction: vi.fn(
        async (
            _firestore: unknown,
            fn: (tx: {
                get: (ref: unknown) => Promise<unknown>;
                set: (ref: unknown, data: unknown) => void;
                update: (ref: unknown, data: unknown) => void;
                delete: (ref: unknown) => void;
            }) => Promise<unknown>,
        ) => {
            const ops: Op[] = [];
            lastTransactionOps = ops;
            return fn({
                get: async () => transactionReadSnap,
                set: (ref, data) => {
                    ops.push({ kind: 'set', ref, data });
                },
                update: (ref, data) => {
                    ops.push({ kind: 'update', ref, data });
                },
                delete: (ref) => {
                    ops.push({ kind: 'delete', ref });
                },
            });
        },
    ),
    onSnapshot: vi.fn(() => vi.fn()),
    query: vi.fn((c: unknown) => c),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn(),
    FieldPath: class {
        readonly segments: string[];
        constructor(...segments: string[]) {
            this.segments = segments;
        }
    },
    writeBatch: vi.fn(() => {
        const ops: Op[] = [];
        batches.push(ops);
        return {
            set: (ref: unknown, data: unknown) => {
                ops.push({ kind: 'set', ref, data });
            },
            update: (ref: unknown, data: unknown) => {
                ops.push({ kind: 'update', ref, data });
            },
            commit: () => batchCommit(),
        };
    }),
    getDoc: vi.fn(async () => {
        if (chatDocRead instanceof Error) throw chatDocRead;
        return chatDocRead;
    }),
}));

vi.mock('#db/firebase.ts', () => ({
    firestore: { _fake: true },
}));

vi.mock('#db/moderation/report.ts', () => ({ default: vi.fn() }));
vi.mock('#db/chats/syncChatParticipants.ts', () => ({
    default: vi.fn(async () => ['user-1', 'user-4']),
}));
vi.mock('#db/moderation/moderate.ts', () => ({ default: vi.fn() }));

vi.mock('#db/Database.ts', () => ({
    HowTos: {},
    Projects: {},
    // SaveTracker reads these when a write fails; without them a failing write
    // throws inside the failure path instead of being recorded.
    SaveFailureReason: {
        FirestoreBatchFailed: 'firestore-batch-failed',
        CloudWriteRefused: 'cloud-write-refused',
    },
}));

import sendModerate from '#db/moderation/moderate.ts';
import sendReport from '#db/moderation/report.ts';
import syncChatParticipants from '#db/chats/syncChatParticipants.ts';
import {
    getDoc,
    getDocs,
    onSnapshot,
    setDoc,
    updateDoc,
} from 'firebase/firestore';
import Chat, {
    ChatDatabase,
    MAX_REACTIONS_PER_MESSAGE,
    messageFromDocument,
    MaxMessageLength,
    unsentMessages,
    upgradeChat,
} from './ChatDatabase.svelte';

/** The one write of a kind to a collection in a batch. */
function writeTo(ops: Op[] | undefined, kind: Op['kind'], collection: string) {
    const found = (ops ?? []).filter(
        (op) =>
            op.kind === kind &&
            isRecord(op.ref) &&
            isRecord(op.ref._ref) &&
            op.ref._ref.collection === collection,
    );
    expect(found, `one ${kind} to ${collection}`).toHaveLength(1);
    return must(found[0], 'the write asserted above');
}

const MessagesOfProject = 'chats/project-1/messages';

function makeChat(
    overrides: Partial<SerializedChat> = {},
    messages: SerializedMessage[] = [],
): Chat {
    return new Chat({
        v: 3,
        moderation: {},
        project: 'project-1',
        participants: ['user-1', 'user-2', 'user-3'],
        messages,
        unread: [],
        type: 'project',
        ...overrides,
    });
}

/** The parts of `Database` the chat database reaches for. A class with private
 *  state has no structural stand-in, so the one suppression is in the factory. */
type DatabaseFake = {
    getUser: () => { uid: string } | null;
    track: unknown;
    write: unknown;
    reportBanner: unknown;
    Projects: { listen: ReturnType<typeof vi.fn> };
    Galleries: { listen: ReturnType<typeof vi.fn> };
    HowTos: { addListener: ReturnType<typeof vi.fn> };
};

function fakeChatDatabase(fake: DatabaseFake): ChatDatabase {
    // @ts-expect-error The fake implements only what this database calls.
    return new ChatDatabase(fake);
}

describe('ChatDatabase granular message operations', () => {
    let db: ChatDatabase;
    let mockDatabase: DatabaseFake;

    beforeEach(() => {
        vi.clearAllMocks();
        lastTransactionOps = [];
        transactionReadSnap = { exists: () => false, data: () => ({}) };
        chatDocRead = { exists: () => false };
        batches = [];

        mockDatabase = {
            getUser: vi.fn(() => ({ uid: 'user-1' })),
            track: vi.fn(<T>(p: Promise<T>) => p),
            write: vi.fn(<T>(p: Promise<T>) => p),
            reportBanner: vi.fn(),
            Projects: {
                listen: vi.fn(),
            },
            Galleries: {
                listen: vi.fn(),
            },
            HowTos: {
                addListener: vi.fn(),
            },
        };

        vi.mocked(getDocs).mockResolvedValue(fakeQuerySnapshot({ docs: [] }));

        db = fakeChatDatabase(mockDatabase);
    });

    describe('addMessage', () => {
        it('writes the message as a document of its own and names it on the chat', async () => {
            const chat = makeChat();

            const sent = must(
                await db.addMessage(chat, 'hello world', undefined),
                'the message sent',
            );

            // One batch, since the rule holds `latest` to a message its writer
            // sent in the same write.
            expect(batches).toHaveLength(1);
            const message = writeTo(batches[0], 'set', MessagesOfProject);
            expect(message.ref).toMatchObject({ _ref: { id: sent.id } });
            expect(message.data).toMatchObject({
                id: sent.id,
                creator: 'user-1',
                text: 'hello world',
            });
            expect(message.data).not.toHaveProperty('reactions');

            const named = fieldsOf(writeTo(batches[0], 'update', 'chats').data);
            // Never the list of messages: that sent the whole conversation.
            expect(Object.keys(named).toSorted()).toEqual(['latest', 'unread']);
            expect(named.latest).toEqual({
                id: sent.id,
                time: sent.time,
                creator: 'user-1',
            });
            // Everyone except the sender is marked unread.
            expect(
                must(
                    Array.isArray(named.unread) ? named.unread : undefined,
                    'the unread list',
                ).toSorted(),
            ).toEqual(['user-2', 'user-3']);
            expect(updateDoc).not.toHaveBeenCalled();
        });

        it('shows the sender the message, as the latest, at once', async () => {
            const chat = makeChat();
            db.updateChat(chat);

            const sent = must(
                await db.addMessage(chat, 'hello world', undefined),
                'the message sent',
            );

            const shown = must(db.chats.get('project-1'), 'the chat');
            expect(shown.getMessages().map((m) => m.id)).toEqual([sent.id]);
            expect(shown.getLatestID()).toBe(sent.id);
        });

        it('tags the message with the chosen language when provided', async () => {
            await db.addMessage(makeChat(), 'hola', 'es');

            expect(
                writeTo(batches[0], 'set', MessagesOfProject).data,
            ).toMatchObject({ text: 'hola', language: 'es' });
        });

        it('leaves the language field unset when no language is chosen', async () => {
            await db.addMessage(makeChat(), 'hello world', undefined);

            expect(
                writeTo(batches[0], 'set', MessagesOfProject).data,
            ).not.toHaveProperty('language');
        });

        it('carries a reply parent and a code reference when given', async () => {
            await db.addMessage(makeChat(), 'this bit', undefined, 'root-1', {
                source: 0,
                path: [{ type: 'Program', index: 1 }],
                code: '1 + 1',
            });

            expect(
                writeTo(batches[0], 'set', MessagesOfProject).data,
            ).toMatchObject({
                replyTo: 'root-1',
                reference: {
                    source: 0,
                    path: [{ type: 'Program', index: 1 }],
                    code: '1 + 1',
                },
            });
        });

        it('leaves the reply and reference fields unset for an ordinary send', async () => {
            await db.addMessage(makeChat(), 'hello world', undefined);

            const data = writeTo(batches[0], 'set', MessagesOfProject).data;
            expect(data).not.toHaveProperty('replyTo');
            expect(data).not.toHaveProperty('reference');
        });

        it('does not send a message longer than the rule takes', async () => {
            const long = 'a'.repeat(MaxMessageLength + 1);
            // Asked before a composer clears itself, so the words are kept.
            expect(db.canSend(long)).toBe(false);
            expect(db.canSend('a'.repeat(MaxMessageLength))).toBe(true);

            expect(
                await db.addMessage(makeChat(), long, undefined),
            ).toBeUndefined();
            expect(batches).toHaveLength(0);
        });
    });

    describe('a message that is a document of its own', () => {
        /** Hand the listener on a conversation's messages some documents. */
        function deliver(documents: Record<string, unknown>[]) {
            const listener: unknown = vi
                .mocked(onSnapshot)
                .mock.calls.at(-1)?.[1];
            if (typeof listener !== 'function')
                throw new Error('nothing is listening');
            listener({
                docChanges: () =>
                    documents.map((data) => ({
                        type: 'added',
                        doc: { id: data.id, data: () => data },
                    })),
            });
        }

        const stored = {
            id: 'm1',
            time: 1000,
            creator: 'user-2',
            text: 'look at this',
        };

        it('is listened to once, for as long as anything shows it', () => {
            const first = db.watchMessages('project-1');
            const second = db.watchMessages('project-1');
            expect(onSnapshot).toHaveBeenCalledTimes(1);
            const stop = must(
                vi.mocked(onSnapshot).mock.results[0],
                'the listener',
            ).value;

            first();
            // Stopping twice is not the other watcher stopping.
            first();
            expect(stop).not.toHaveBeenCalled();
            second();
            expect(stop).toHaveBeenCalledTimes(1);

            db.watchMessages('project-1');
            expect(onSnapshot).toHaveBeenCalledTimes(2);
        });

        // A conversation started offline is listened to before it is in
        // the cloud, and that listener is refused for good.
        it('is listened to again by the next view after a refusal', () => {
            const stop = db.watchMessages('project-1');
            const refuse: unknown = vi.mocked(onSnapshot).mock.calls[0]?.[2];
            if (typeof refuse !== 'function') throw new Error('no handler');
            vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
            refuse(new Error('permission-denied'));

            const again = db.watchMessages('project-1');
            expect(onSnapshot).toHaveBeenCalledTimes(2);
            const live = must(
                vi.mocked(onSnapshot).mock.results[1],
                'the second listener',
            ).value;
            // Both watchers now hold the one that works.
            stop();
            expect(live).not.toHaveBeenCalled();
            again();
            expect(live).toHaveBeenCalledTimes(1);
        });

        it('is shown in its conversation, with reactions by emoji', () => {
            db.updateChat(makeChat());
            const heard = vi.fn();
            db.onChatUpdated('project-1', heard);
            db.watchMessages('project-1');

            deliver([
                {
                    ...stored,
                    reactions: { 'user-1': ['👍', '🎉'], 'user-3': ['👍'] },
                },
            ]);

            const shown = must(db.chats.get('project-1'), 'the chat');
            expect(shown.getMessages()).toEqual([
                {
                    ...stored,
                    reactions: { '👍': ['user-1', 'user-3'], '🎉': ['user-1'] },
                },
            ]);
            expect(heard).toHaveBeenCalledTimes(1);
        });

        it('is how the message is, whatever the chat’s list still holds', () => {
            db.watchMessages('project-1');
            deliver([{ ...stored, text: null }]);

            // Copied to a document and then withdrawn there; the list's copy
            // is the older one, and arrives after.
            db.updateChat(makeChat({}, [stored]));

            expect(
                must(db.chats.get('project-1'), 'the chat').getMessage('m1')
                    ?.text,
            ).toBeNull();
        });

        it('takes a reaction as a change to the reactor’s own key', async () => {
            const chat = makeChat();
            db.updateChat(chat);
            db.watchMessages('project-1');
            deliver([stored]);

            expect(db.toggleReaction(chat, stored, '👍', true)).toBe(true);

            expect(updateDoc).toHaveBeenCalledTimes(1);
            const [ref, path, operation] = must(
                vi.mocked(updateDoc).mock.calls[0],
                'the updateDoc call asserted above',
            );
            expect(ref).toMatchObject({
                _ref: { collection: MessagesOfProject, id: 'm1' },
            });
            // By person, which is what lets the rule say whose it is.
            expect(path).toMatchObject({ segments: ['reactions', 'user-1'] });
            expect(opElements(operation)).toEqual(['👍']);
            expect(operation).toMatchObject({ _op: 'arrayUnion' });
            expect(lastTransactionOps).toHaveLength(0);

            db.toggleReaction(chat, stored, '👍', false);
            expect(vi.mocked(updateDoc).mock.calls[1]?.[2]).toMatchObject({
                _op: 'arrayRemove',
            });
        });

        it('is withdrawn by taking its words away, and nothing else', async () => {
            const chat = makeChat();
            db.updateChat(chat);
            db.watchMessages('project-1');
            const mine = { ...stored, creator: 'user-1' };
            deliver([mine]);

            await db.deleteMessage(chat, mine);

            const [ref, data] = must(
                vi.mocked(updateDoc).mock.calls[0],
                'the updateDoc call the withdrawal made',
            );
            expect(ref).toMatchObject({
                _ref: { collection: MessagesOfProject, id: 'm1' },
            });
            expect(data).toEqual({ text: null });
            expect(lastTransactionOps).toHaveLength(0);
            // And it stays withdrawn when the chat next arrives.
            db.updateChat(makeChat());
            expect(
                must(db.chats.get('project-1'), 'the chat').getMessage('m1')
                    ?.text,
            ).toBeNull();
        });

        // Older than the newest page, or shown from this device's cache: the
        // list does not hold it and this session never read its document.
        // Deciding by what the session held wrote the list back unchanged.
        it('is withdrawn there even when this session never read it', async () => {
            const chat = makeChat({}, [{ ...stored, creator: 'user-1' }]);
            transactionReadSnap = {
                exists: () => true,
                data: () => makeChat().getData(),
            };

            await db.deleteMessage(chat, { ...stored, creator: 'user-1' });

            expect(lastTransactionOps).toHaveLength(0);
            const [ref, data] = must(
                vi.mocked(updateDoc).mock.calls[0],
                'the updateDoc call the withdrawal made',
            );
            expect(ref).toMatchObject({
                _ref: { collection: MessagesOfProject, id: 'm1' },
            });
            expect(data).toEqual({ text: null });
        });

        it('is not read from something that is not a message', () => {
            expect(messageFromDocument({ id: 'm1' })).toBeUndefined();
            expect(messageFromDocument(undefined)).toBeUndefined();
            expect(messageFromDocument(stored)).toEqual(stored);
        });
    });

    describe('markChatRead', () => {
        const message = (id: string, time: number): SerializedMessage => ({
            id,
            text: 'hi',
            time,
            creator: 'user-2',
        });

        it("writes the reader's place to their own document and leaves the chat alone", async () => {
            const chat = makeChat({ unread: ['user-1'] }, [
                message('m1', 1),
                message('m2', 2),
            ]);

            await db.markChatRead(chat, 'user-1');

            // The chat is what every participant listens to: a write to it
            // sends the whole conversation to all of them.
            expect(updateDoc).not.toHaveBeenCalled();
            expect(setDoc).toHaveBeenCalledTimes(1);
            const [ref, data, options] = must(
                vi.mocked(setDoc).mock.calls[0],
                'the setDoc call asserted above',
            );
            expect(ref).toMatchObject({
                _ref: { collection: 'chatReads', id: 'user-1' },
            });
            expect(data).toEqual({ read: { 'project-1': 'm2' } });
            expect(options).toEqual({ merge: true });
        });

        it('writes nothing when the latest message is already the one read', async () => {
            const chat = makeChat({ unread: ['user-1'] }, [message('m1', 1)]);
            await db.markChatRead(chat, 'user-1');
            await db.markChatRead(chat, 'user-1');
            expect(setDoc).toHaveBeenCalledTimes(1);

            await db.markChatRead(makeChat({ unread: ['user-1'] }), 'user-1');
            expect(setDoc).toHaveBeenCalledTimes(1);
        });
    });

    describe('requestParticipants', () => {
        it('asks the server and writes nothing itself', async () => {
            await db.requestParticipants(makeChat(), ['user-1', 'user-4']);

            expect(syncChatParticipants).toHaveBeenCalledExactlyOnceWith(
                'project-1',
            );
            // The list decides who may read the chat; the rules refuse a
            // client's write of it.
            expect(updateDoc).not.toHaveBeenCalled();
            expect(setDoc).not.toHaveBeenCalled();
        });

        it('asks once for the same list, and again when the list wanted changes', async () => {
            const chat = makeChat();
            await db.requestParticipants(chat, ['user-1', 'user-4']);
            await db.requestParticipants(chat, ['user-1', 'user-4']);
            expect(syncChatParticipants).toHaveBeenCalledTimes(1);

            vi.mocked(syncChatParticipants).mockResolvedValueOnce(['user-1']);
            await db.requestParticipants(chat, ['user-1']);
            expect(syncChatParticipants).toHaveBeenCalledTimes(2);
        });

        it('asks once more when the server had yet to see the change, and then stops', async () => {
            // An edit is asked about before its save lands, so the server
            // answers with the list as the project still says it.
            vi.mocked(syncChatParticipants).mockResolvedValue(['user-1']);
            const chat = makeChat();
            const wanted = ['user-1', 'user-9'];
            await db.requestParticipants(chat, wanted);
            await db.requestParticipants(chat, wanted);
            expect(syncChatParticipants).toHaveBeenCalledTimes(2);
            await db.requestParticipants(chat, wanted);
            expect(syncChatParticipants).toHaveBeenCalledTimes(2);
        });

        it('asks again after a request that did not get through', async () => {
            vi.mocked(syncChatParticipants).mockResolvedValueOnce(undefined);
            const chat = makeChat();
            await db.requestParticipants(chat, ['user-1', 'user-4']);
            await db.requestParticipants(chat, ['user-1', 'user-4']);
            expect(syncChatParticipants).toHaveBeenCalledTimes(2);
        });
    });

    describe('reportMessage', () => {
        it('asks the callable rather than writing the chat, and never names the reporter', async () => {
            // Reporting moved server-side in #938: a participant naming their
            // own reviewers is the same mistake as a creator clearing their own
            // strikes, and the report carries the message's text out of a
            // document every participant can read.
            const existing: SerializedMessage = {
                id: 'm1',
                time: 1000,
                creator: 'user-2',
                text: 'flagged content',
            };

            await db.reportMessage(makeChat({}, [existing]), existing);

            expect(sendReport).toHaveBeenCalledWith({
                kind: 'chat',
                subject: 'project-1',
                message: 'm1',
            });
            // Nothing about the reporter, and no write to the chat document.
            expect(lastTransactionOps).toHaveLength(0);
        });

        it('reflects the pending state locally so the message hides at once', async () => {
            const existing: SerializedMessage = {
                id: 'm1',
                time: 1000,
                creator: 'user-2',
                text: 'flagged content',
            };
            await db.reportMessage(makeChat({}, [existing]), existing);
            expect(db.chats.get('project-1')?.getMessageModeration('m1')).toBe(
                'pending',
            );
        });
    });

    describe('moderateMessage', () => {
        it('asks the callable, carrying the reason the decision found', async () => {
            const existing: SerializedMessage = {
                id: 'm1',
                time: 1000,
                creator: 'user-2',
                text: 'flagged content',
            };

            await db.moderateMessage(
                makeChat({}, [existing]),
                existing,
                'removed',
                { violence: true },
                'Please keep it kind.',
            );

            expect(sendModerate).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'chat',
                    subject: 'project-1',
                    message: 'm1',
                    flags: { violence: true },
                    note: 'Please keep it kind.',
                    // A curator's decision is never a platform warning.
                    strike: false,
                }),
            );
        });
    });

    describe('saveMessageTranslations', () => {
        // The chat's own messages decide what may be cached, so a chat with
        // none caches nothing. Two earlier tests here passed `makeChat()` with
        // no messages and then asserted setDoc was called; they could only ever
        // have failed.
        const messages: SerializedMessage[] = [
            { id: 'm1', time: 1, creator: 'user-2', text: 'hello' },
            { id: 'm2', time: 2, creator: 'user-3', text: 'world' },
        ];

        it("writes translated entries to the chat's language document with merge", async () => {
            await db.saveMessageTranslations(
                makeChat({}, messages),
                'es',
                new Map([
                    ['m1', 'hola'],
                    ['m2', 'mundo'],
                ]),
                {},
            );

            // Nothing touches the chat document itself.
            expect(lastTransactionOps).toHaveLength(0);
            expect(setDoc).toHaveBeenCalledTimes(1);
            const [ref, data, options] = must(
                vi.mocked(setDoc).mock.calls[0],
                'the setDoc call asserted above',
            );
            expect(ref).toMatchObject({
                _ref: { collection: 'chats/project-1/translations', id: 'es' },
            });
            expect(data).toEqual({ m1: 'hola', m2: 'mundo' });
            expect(options).toEqual({ merge: true });
        });

        it('does nothing when the translation map is empty', async () => {
            await db.saveMessageTranslations(
                makeChat({}, messages),
                'es',
                new Map(),
                {},
            );
            expect(setDoc).not.toHaveBeenCalled();
            expect(lastTransactionOps).toHaveLength(0);
        });

        it('never reads the document it is about to write', async () => {
            // What is cached is what the caller's live subscription already
            // delivered, so re-reading here would be a second round trip for an
            // answer in hand — and a racy one, since another viewer's merge
            // could land in between and lose its fresh entry as stale.
            await db.saveMessageTranslations(
                makeChat({}, messages),
                'fr',
                new Map([['m1', 'bonjour']]),
                { m2: 'monde' },
            );
            expect(getDoc).not.toHaveBeenCalled();
        });

        it('forgets what it holds for a message the chat no longer keeps', async () => {
            // A chat trims its own oldest messages past 128KB. A translation of
            // one that has gone would never be shown and would grow this
            // document without bound.
            await db.saveMessageTranslations(
                makeChat({}, messages),
                'es',
                new Map([['m1', 'hola']]),
                { gone: 'adiós' },
            );
            const [, data] = must(
                vi.mocked(setDoc).mock.calls[0],
                'the setDoc call the operation made',
            );
            expect(data).toEqual({
                m1: 'hola',
                gone: { _op: 'deleteField' },
            });
        });

        it('keeps the newest translations when they exceed the budget', async () => {
            // Newest first, matching which end of the conversation the chat
            // itself trims, so the cache stays a subset of what is readable.
            const long = 'x'.repeat(100_000);
            await db.saveMessageTranslations(
                makeChat({}, messages),
                'es',
                new Map([
                    ['m1', long],
                    ['m2', long],
                ]),
                {},
            );
            const [, data] = must(
                vi.mocked(setDoc).mock.calls[0],
                'the setDoc call the operation made',
            );
            expect(Object.keys(data)).toEqual(['m2']);
        });
    });

    describe('subscribeChatTranslations', () => {
        it('opens a snapshot listener on the sidecar document', () => {
            const cb = vi.fn();
            db.subscribeChatTranslations('project-1', 'es', cb);
            expect(onSnapshot).toHaveBeenCalledTimes(1);
            const [ref] = must(
                vi.mocked(onSnapshot).mock.calls[0],
                'the onSnapshot call asserted above',
            );
            expect(ref).toMatchObject({
                _ref: { collection: 'chats/project-1/translations', id: 'es' },
            });
        });

        it('returns an unsubscribe function from onSnapshot', () => {
            const unsub = db.subscribeChatTranslations(
                'project-1',
                'ja',
                vi.fn(),
            );
            expect(typeof unsub).toBe('function');
        });
    });

    describe('toggleReaction', () => {
        /** Let the transaction settle. The reaction write is deliberately not
         *  awaited — an announcement that waits for the network never comes —
         *  so the assertion has to wait for it rather than the caller. */
        const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

        /** The conversation the transaction will read back, holding one
         *  message with whatever reactions the test needs. */
        function readsMessage(message: SerializedMessage) {
            transactionReadSnap = {
                exists: () => true,
                data: () => ({
                    v: 3,
                    moderation: {},
                    project: 'project-1',
                    participants: ['user-1', 'user-2'],
                    messages: [message],
                    unread: [],
                    type: 'project',
                }),
            };
        }

        const message: SerializedMessage = {
            id: 'm1',
            time: 1000,
            creator: 'user-2',
            text: 'look at this',
        };

        it('adds the reacting creator to the emoji in a transaction', async () => {
            readsMessage(message);

            const added = db.toggleReaction(
                makeChat({}, [message]),
                message,
                '👍',
                true,
            );
            await settled();

            expect(added).toBe(true);
            const data = {
                messages: messagesOf(
                    fieldsOf(
                        must(lastTransactionOps[0], 'the transaction').data,
                    ).messages,
                ),
            };
            expect(data.messages[0]?.reactions).toEqual({ '👍': ['user-1'] });
        });

        it('drops an emoji nobody is left choosing', async () => {
            const reacted = { ...message, reactions: { '👍': ['user-1'] } };
            readsMessage(reacted);

            db.toggleReaction(makeChat({}, [reacted]), reacted, '👍', false);
            await settled();

            // The emoji goes rather than being left as an empty list, and with
            // the last emoji gone the field goes too, so an abandoned reaction
            // doesn't sit in the document forever.
            const data = {
                messages: messagesOf(
                    fieldsOf(
                        must(lastTransactionOps[0], 'the transaction').data,
                    ).messages,
                ),
            };
            expect(data.messages[0]?.reactions).toBeUndefined();
        });

        it('keeps other creators reacting when one takes theirs back', async () => {
            const reacted = {
                ...message,
                reactions: { '👍': ['user-1', 'user-2'] },
            };
            readsMessage(reacted);

            db.toggleReaction(makeChat({}, [reacted]), reacted, '👍', false);
            await settled();

            const data = {
                messages: messagesOf(
                    fieldsOf(
                        must(lastTransactionOps[0], 'the transaction').data,
                    ).messages,
                ),
            };
            expect(data.messages[0]?.reactions).toEqual({ '👍': ['user-2'] });
        });

        it('stores a reaction under its bare codepoints', async () => {
            readsMessage(message);

            // ❤️ carries U+FE0F. A presentation selector says how a glyph is
            // drawn, not which glyph it is, so keying on it would give ❤ and
            // ❤️ one count each — and which one someone sent would depend on
            // whether they used the quick row or the chooser.
            db.toggleReaction(makeChat({}, [message]), message, '❤️', true);
            await settled();

            const data = {
                messages: messagesOf(
                    fieldsOf(
                        must(lastTransactionOps[0], 'the transaction').data,
                    ).messages,
                ),
            };
            expect(Object.keys(data.messages[0]?.reactions ?? {})).toEqual([
                '❤',
            ]);
        });

        it('refuses a new emoji past the cap, and says so', async () => {
            // Full of distinct emoji, none of them the one being added.
            const reactions = Object.fromEntries(
                Array.from({ length: MAX_REACTIONS_PER_MESSAGE }, (_, i) => [
                    String.fromCodePoint(0x1f600 + i),
                    ['user-2'],
                ]),
            );
            const full = { ...message, reactions };
            readsMessage(full);

            const added = db.toggleReaction(
                makeChat({}, [full]),
                full,
                '🎉',
                true,
            );
            await settled();

            // Refused rather than silently ignored, so the caller can say why,
            // and nothing was written.
            expect(added).toBe(false);
            expect(lastTransactionOps).toHaveLength(0);
        });

        it('still lets a creator join an emoji the message already has when full', async () => {
            const reactions = Object.fromEntries(
                Array.from({ length: MAX_REACTIONS_PER_MESSAGE }, (_, i) => [
                    String.fromCodePoint(0x1f600 + i),
                    ['user-2'],
                ]),
            );
            const full = { ...message, reactions };
            readsMessage(full);

            const added = db.toggleReaction(
                makeChat({}, [full]),
                full,
                '😀',
                true,
            );
            await settled();

            expect(added).toBe(true);
        });
    });

    describe('deleteMessage', () => {
        it('uses a transaction that nulls the message text in-place', async () => {
            const existingMessage: SerializedMessage = {
                id: 'm1',
                time: 1000,
                creator: 'user-1',
                text: 'oops',
            };
            transactionReadSnap = {
                exists: () => true,
                data: () => ({
                    v: 3,
                    moderation: {},
                    project: 'project-1',
                    participants: ['user-1', 'user-2'],
                    messages: [existingMessage],
                    unread: [],
                    type: 'project',
                }),
            };

            await db.deleteMessage(
                makeChat({}, [existingMessage]),
                existingMessage,
            );

            const data = {
                messages: messagesOf(
                    fieldsOf(
                        must(lastTransactionOps[0], 'the transaction').data,
                    ).messages,
                ),
            };
            expect(data.messages[0]).toMatchObject({
                id: 'm1',
                text: null,
            });
        });

        it('deletes the message from every language the chat has cached', async () => {
            const existingMessage: SerializedMessage = {
                id: 'm1',
                time: 1000,
                creator: 'user-1',
                text: 'oops',
            };
            transactionReadSnap = {
                exists: () => true,
                data: () => ({
                    v: 2,
                    project: 'project-1',
                    participants: ['user-1', 'user-2'],
                    messages: [existingMessage],
                    unread: [],
                    type: 'project',
                }),
            };
            vi.mocked(getDocs).mockResolvedValue(
                fakeQuerySnapshot({
                    docs: [
                        {
                            ref: {
                                _ref: {
                                    collection: 'chats/project-1/translations',
                                    id: 'es',
                                },
                            },
                        },
                    ],
                }),
            );

            await db.deleteMessage(
                makeChat({}, [existingMessage]),
                existingMessage,
            );

            expect(updateDoc).toHaveBeenCalledTimes(1);
            const [ref, data] = must(
                vi.mocked(updateDoc).mock.calls[0],
                'the updateDoc call asserted above',
            );
            expect(ref).toMatchObject({
                _ref: { collection: 'chats/project-1/translations', id: 'es' },
            });
            expect(data).toEqual({ m1: { _op: 'deleteField' } });
        });
    });

    /**
     * The chat update rule is an allowlist — `hasOnly(['messages','unread',
     * 'participants'])` — so a whole-document write is refused the moment any
     * other field has fallen behind the server's copy, which `moderation` does
     * every time a message is reported or decided. The refusal is silent, and
     * the replay used to push the same refused document forever (#1349).
     */
    describe('a retried save sends what this account wrote and the cloud lacks', () => {
        /** The replay reads the stored chat before it writes, and
         *  flushUnsaved does not wait for it, so let it run to its end. */
        const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

        /** Send a message whose save fails in a way worth retrying, so its
         *  conversation stays queued for the replay. */
        async function sendUnsaved(): Promise<SerializedMessage> {
            const chat = makeChat({ language: 'en-US' });
            db.updateChat(chat);
            batchCommit.mockRejectedValueOnce(new Error('offline'));
            const sent = must(
                await db.addMessage(chat, 'sent offline', undefined),
                'the message sent',
            );
            await settled();
            vi.clearAllMocks();
            batches = [];
            return sent;
        }

        /** The chat as the cloud holds it, with these in its list. */
        function cloudHolds(messages: SerializedMessage[]) {
            chatDocRead = {
                exists: () => true,
                data: () => ({
                    ...makeChat({ language: 'en-US' }).getData(),
                    messages,
                }),
            };
        }

        /** The newest message documents the cloud holds. */
        function cloudPage(messages: SerializedMessage[]) {
            vi.mocked(getDocs).mockResolvedValue(
                // @ts-expect-error Only the part the database reads.
                { docs: messages.map((message) => ({ data: () => message })) },
            );
        }

        it('sends the message again as a document, and never the list', async () => {
            const sent = await sendUnsaved();
            cloudHolds([
                { id: 'old', time: 1, creator: 'user-2', text: 'earlier' },
            ]);

            await db.flushUnsaved();
            await settled();

            expect(batches).toHaveLength(1);
            expect(
                writeTo(batches[0], 'set', MessagesOfProject).data,
            ).toMatchObject({ id: sent.id, text: 'sent offline' });
            const named = fieldsOf(writeTo(batches[0], 'update', 'chats').data);
            // This device's list sent blind is what erased other people's
            // messages, and who is in the chat is the server's to say.
            expect(Object.keys(named).toSorted()).toEqual(['latest', 'unread']);
            expect(named.latest).toMatchObject({ id: sent.id });
            expect(batchCommit).toHaveBeenCalledTimes(1);
            expect(setDoc).not.toHaveBeenCalled();
            expect(updateDoc).not.toHaveBeenCalled();
        });

        it('sends nothing the cloud already holds', async () => {
            const sent = await sendUnsaved();
            cloudHolds([]);
            // It arrived after all: the commit's answer was what was lost.
            cloudPage([sent]);

            await db.flushUnsaved();
            await settled();

            expect(batches[0]).toEqual([]);
        });

        it('does not name its message the latest when the cloud holds a newer one', async () => {
            const sent = await sendUnsaved();
            cloudHolds([]);
            cloudPage([
                {
                    id: 'newer',
                    time: sent.time + 1000,
                    creator: 'user-2',
                    text: 'said meanwhile',
                },
            ]);

            await db.flushUnsaved();
            await settled();

            expect(batches[0]?.map((op) => op.kind)).toEqual(['set']);
        });

        it('creates the conversation with its message when there is none', async () => {
            // A chat created offline may never have reached the server at all:
            // Firestore keeps an in-memory cache only, so this replay is the
            // durability.
            const sent = await sendUnsaved();
            chatDocRead = { exists: () => false };

            await db.flushUnsaved();
            await settled();

            const born = fieldsOf(writeTo(batches[0], 'set', 'chats').data);
            // Born complete, or the next reader can't parse it: the listener
            // uses the raw document rather than what ChatSchema.parse returns,
            // so zod's `moderation` default never lands.
            expect(born).toHaveProperty('moderation');
            expect(born).toHaveProperty('v', 3);
            expect(born.messages).toEqual([]);
            expect(born).not.toHaveProperty('latest');
            expect(
                writeTo(batches[0], 'set', MessagesOfProject).data,
            ).toMatchObject({ id: sent.id });
            expect(
                fieldsOf(writeTo(batches[0], 'update', 'chats').data).latest,
            ).toMatchObject({ id: sent.id });
        });

        it('does not create one it could not check for', async () => {
            // Not knowing must never create: a chat conjured out of a failed
            // read would overwrite whatever is actually stored.
            await sendUnsaved();
            chatDocRead = new FirebaseError('unavailable', 'Offline');

            await db.flushUnsaved();
            await settled();

            expect(batchCommit).not.toHaveBeenCalled();
        });

        it('keeps a message queued while nobody is signed in to send it', async () => {
            await sendUnsaved();
            cloudHolds([]);
            mockDatabase.getUser = vi.fn(() => null);

            await db.flushUnsaved();
            await settled();
            expect(batchCommit).not.toHaveBeenCalled();
            expect(db.unsavedIDs.has('project-1')).toBe(true);

            // Signed in again, it goes.
            mockDatabase.getUser = vi.fn(() => ({ uid: 'user-1' }));
            await db.flushUnsaved();
            await settled();
            expect(batchCommit).toHaveBeenCalledTimes(1);
            expect(batches[0]).toHaveLength(2);
        });

        it('leaves alone one it cannot read', async () => {
            await sendUnsaved();
            chatDocRead = { exists: () => true, data: () => ({ v: 99 }) };

            await db.flushUnsaved();
            await settled();

            expect(batchCommit).not.toHaveBeenCalled();
        });
    });
});

/**
 * Upgrade-on-load coverage for chats. Old chat docs are upgraded when a snapshot
 * arrives (upgradeChat), so a regression silently corrupts every pre-v2/v3 chat on
 * load. v1 → v2 adds the `type` discriminator; v2 → v3 adds an optional `language`.
 */
describe('withMergedMessages', () => {
    // Every call site is `incoming.withMergedMessages(existingLocalMessages)`,
    // so which side wins a collision decides whether a moderator's decision can
    // be shadowed by a stale local copy of the same message. It must be the
    // incoming one.
    it('keeps a local-only message the incoming chat has not seen yet', () => {
        const incoming = makeChat({}, [
            { id: 'm1', time: 1, creator: 'user-1', text: 'landed' },
        ]);
        const merged = incoming.withMergedMessages([
            { id: 'm2', time: 2, creator: 'user-1', text: 'still sending' },
        ]);
        expect(merged.getMessages().map((m) => m.id)).toEqual(['m1', 'm2']);
    });

    it('lets the incoming copy win a collision, so a decision is not shadowed', () => {
        // A decision lives on the chat's moderation map now, not on the
        // message, and the map is not merged per-message: whatever the incoming
        // chat says is what stands. A stale local copy therefore cannot hide a
        // takedown, which is what this asserted before the move.
        const incoming = makeChat({ moderation: { m1: 'removed' } }, [
            { id: 'm1', time: 1, creator: 'user-1', text: 'hi' },
        ]);
        const merged = incoming.withMergedMessages([
            { id: 'm1', time: 1, creator: 'user-1', text: 'hi' },
        ]);
        expect(merged.getMessageModeration('m1')).toBe('removed');
    });

    it('sorts the result by time', () => {
        const incoming = makeChat({}, [
            { id: 'm3', time: 3, creator: 'user-1', text: 'c' },
        ]);
        const merged = incoming.withMergedMessages([
            { id: 'm1', time: 1, creator: 'user-1', text: 'a' },
        ]);
        expect(merged.getMessages().map((m) => m.time)).toEqual([1, 3]);
    });
});

describe('upgradeChat (upgrade-on-load)', () => {
    /** A v2 chat carrying a `moderation` map the v2 type doesn't declare —
     *  which is the whole point: it is what a document looks like after the
     *  callables have written to it but before the migration has run. Built by
     *  spread rather than as one literal, since the field is genuinely not part
     *  of the v2 shape. */
    function v2WithModeration(
        messages: SerializedChatUnknownVersion['messages'],
        moderation: Record<string, string>,
    ): SerializedChatUnknownVersion {
        const base: SerializedChatUnknownVersion = {
            v: 2,
            project: 'p1',
            participants: ['u1'],
            messages,
            unread: [],
            type: 'project',
        };
        return { ...base, ...{ moderation } };
    }

    it('upgrades a v1 doc all the way to the current shape', () => {
        const v1 = {
            v: 1 as const,
            project: 'p1',
            participants: ['u1', 'u2'],
            messages: [{ id: 'm1', time: 1, creator: 'u1', text: 'hi' }],
            unread: ['u2'],
        };
        const upgraded = upgradeChat(v1);
        // v1 chains all the way through: the upgrader is recursive, so a
        // document that has sat untouched since v1 lands on the current shape
        // rather than one step along.
        expect(upgraded.v).toBe(3);
        expect(upgraded.type).toBe('project');
        expect(upgraded.language).toBeUndefined();
        // v1 user data is preserved across the upgrade.
        expect(upgraded.project).toBe('p1');
        expect(upgraded.participants).toEqual(['u1', 'u2']);
        expect(upgraded.messages).toHaveLength(1);
        expect(upgraded.messages[0]).toMatchObject({ id: 'm1', text: 'hi' });
        expect(upgraded.unread).toEqual(['u2']);
    });

    it('upgrades a v2 doc to v3, lifting moderation off its messages', () => {
        const upgraded = upgradeChat({
            v: 2,
            project: 'p1',
            participants: ['u1'],
            messages: [
                {
                    id: 'm1',
                    time: 1,
                    creator: 'u1',
                    text: 'hi',
                    moderation: 'removed',
                    reporter: 'u2',
                    moderator: 'u3',
                },
            ],
            unread: [],
            type: 'howto',
        });
        expect(upgraded.v).toBe(3);
        expect(upgraded.moderation).toEqual({ m1: 'removed' });
        // The reporter's identity is gone from the chat entirely — the whole
        // point of the move. Asserted on the object the listener actually uses,
        // which is this one and not zod's parse of it.
        expect(upgraded.messages[0]).not.toHaveProperty('reporter');
        expect(upgraded.messages[0]).not.toHaveProperty('moderator');
        expect(upgraded.messages[0]).not.toHaveProperty('moderation');
    });

    it('keeps a decision the server already wrote onto a v2 document', () => {
        // Rules, client, and functions all deploy together, so between that
        // deploy and the migration a chat sits at v2 while the callables write
        // the v3 map onto it — the Admin SDK writes one field, it doesn't bump
        // the version. Rebuilding the map from the messages alone would throw
        // that away, and a message someone had just reported would read as
        // deleted rather than as waiting for review.
        const upgraded = upgradeChat(
            v2WithModeration(
                [
                    { id: 'm1', time: 1, creator: 'u1', text: null },
                    { id: 'm2', time: 2, creator: 'u1', text: 'hi' },
                ],
                { m1: 'pending' },
            ),
        );
        expect(upgraded.moderation.m1).toBe('pending');
    });

    it('prefers the chat’s own map over a leftover field on a message', () => {
        // The message-level value is the stale one: it is what the old client
        // wrote, and the map is what the server has decided since.
        const upgraded = upgradeChat(
            v2WithModeration(
                [
                    {
                        id: 'm1',
                        time: 1,
                        creator: 'u1',
                        text: 'hi',
                        moderation: 'pending',
                    },
                ],
                { m1: 'removed' },
            ),
        );
        expect(upgraded.moderation.m1).toBe('removed');
    });

    it('ignores a moderation map that is not one', () => {
        const upgraded = upgradeChat(
            v2WithModeration(
                [{ id: 'm1', time: 1, creator: 'u1', text: 'hi' }],
                { m1: 'nonsense' },
            ),
        );
        expect(upgraded.moderation).toEqual({});
    });

    it('an already-latest v3 doc upgrades to itself', () => {
        const v3: SerializedChat = {
            v: 3,
            project: 'p1',
            participants: ['u1'],
            messages: [],
            moderation: {},
            unread: [],
            type: 'howto' as const,
        };
        expect(upgradeChat(v3)).toEqual(v3);
    });

    // `language` was added to v3 in place rather than as a v4, so a document
    // written before it existed and one written after are both v3 and both have
    // to survive the upgrader untouched.
    it('a v3 doc carries its language through unchanged', () => {
        const v3: SerializedChat = {
            v: 3,
            project: 'p1',
            participants: ['u1'],
            messages: [
                {
                    id: 'm1',
                    time: 1,
                    creator: 'u1',
                    text: 'hola',
                    language: 'es-MX',
                },
            ],
            moderation: {},
            unread: [],
            type: 'project',
            language: 'en-US',
        };
        expect(upgradeChat(v3)).toEqual(v3);
    });

    // `replyTo`, `reactions`, and `reference` were added to v3 in place for the
    // same reason `language` was. The v2 branch rebuilds each message field by
    // field, so a field it doesn't name is stripped on every read of a document
    // the migration hasn't reached — which would lose a reply's parent, all of
    // a message's reactions, and the code it is about, silently.
    it('carries replies, reactions, and references off a v2 doc', () => {
        const upgraded = upgradeChat({
            v: 2,
            project: 'p1',
            participants: ['u1'],
            messages: [
                { id: 'root', time: 1, creator: 'u1', text: 'look here' },
                {
                    id: 'm1',
                    time: 2,
                    creator: 'u2',
                    text: 'agreed',
                    replyTo: 'root',
                    reactions: { '👍': ['u1'] },
                    reference: {
                        source: 0,
                        path: [{ type: 'Program', index: 1 }],
                        code: '1 + 1',
                    },
                },
            ],
            unread: [],
            type: 'project',
        });

        expect(upgraded.messages[1]).toMatchObject({
            replyTo: 'root',
            reactions: { '👍': ['u1'] },
            reference: {
                source: 0,
                path: [{ type: 'Program', index: 1 }],
                code: '1 + 1',
            },
        });
    });

    it('a v3 doc carries its replies, reactions, and references unchanged', () => {
        const v3: SerializedChat = {
            v: 3,
            project: 'p1',
            participants: ['u1'],
            messages: [
                { id: 'root', time: 1, creator: 'u1', text: 'look here' },
                {
                    id: 'm1',
                    time: 2,
                    creator: 'u2',
                    text: 'agreed',
                    replyTo: 'root',
                    reactions: { '👍': ['u1'] },
                    reference: {
                        source: 0,
                        path: [{ type: 'Program', index: 1 }],
                        code: '1 + 1',
                    },
                },
            ],
            moderation: {},
            unread: [],
            type: 'project',
        };
        expect(upgradeChat(v3)).toEqual(v3);
    });

    it('throws on an unknown version', () => {
        // @ts-expect-error — deliberately invalid version for the test.
        expect(() => upgradeChat({ v: 999, project: 'p1' })).toThrow();
    });
});

describe('the messages a retry sends', () => {
    const mine = (id: string, time: number): SerializedMessage => ({
        id,
        time,
        creator: 'me',
        text: id,
    });
    const theirs = { id: 't', time: 5, creator: 'them', text: 'hello' };

    it('sends what this account wrote that the cloud has never seen', () => {
        const local = [mine('a', 1), theirs, mine('b', 6)];
        expect(
            unsentMessages(local, 'me', [mine('a', 1)], [], true).map(
                (m) => m.id,
            ),
        ).toEqual(['b']);
        // In the chat's list or a document of its own: either is seen.
        expect(unsentMessages(local, 'me', [], [mine('a', 1)], true)).toEqual([
            mine('b', 6),
        ]);
    });

    it('never sends what someone else wrote, or words since withdrawn', () => {
        // Someone else's is theirs to send, and a message with no words is
        // one the rule would refuse to create.
        expect(
            unsentMessages(
                [theirs, { ...mine('c', 7), text: null }],
                'me',
                [],
                [],
                true,
            ),
        ).toEqual([]);
    });

    it('takes one older than the newest page as sent', () => {
        // Past what was read, it cannot be told from one that arrived, and
        // sending it again would be refused as a change to it.
        const page = [mine('p', 10), { ...theirs, time: 12 }];
        expect(
            unsentMessages(
                [mine('old', 3), mine('new', 11)],
                'me',
                [],
                page,
                false,
            ).map((m) => m.id),
        ).toEqual(['new']);
        // When the page is the whole conversation, an old one is unsent.
        expect(
            unsentMessages([mine('old', 3)], 'me', [], page, true).map(
                (m) => m.id,
            ),
        ).toEqual(['old']);
    });
});
