import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

/**
 * Security-rules tests for chats — the first they have ever had.
 *
 * A chat document is a conversation several people share, so who may destroy it
 * is not the same question as who may take part in it. Deleting a project is
 * the only path that deletes a chat, and only a project's owner may delete it,
 * so that is what the delete rule reads.
 */

const Users = {
    Owner: 'rulestest-chat-owner',
    Collaborator: 'rulestest-chat-collaborator',
    Stranger: 'rulestest-chat-stranger',
    Mod: 'rulestest-chat-mod',
    /** Curates the gallery the how-to below is in. */
    Curator: 'rulestest-chat-curator',
};

/** A chat's document id is its project's id, which is what the rule relies on. */
const Chat = 'rulestest-chat-project';
/** A chat whose subject doesn't exist at all. */
const Orphan = 'rulestest-chat-orphan';
/** A how-to's chat: same shape, but its id names a how-to (#1353). */
const HowToChat = 'rulestest-chat-howto';
/** The gallery that how-to is in. */
const HowToGallery = 'rulestest-chat-howto-gallery';
/** A cache whose conversation has been deleted, which is what the client can
 *  never clean up and the `chatDeleted` trigger exists for. */
const Gone = 'rulestest-chat-gone';

let env: RulesTestEnvironment;

function as(uid: string, claims?: Record<string, unknown>) {
    return env.authenticatedContext(uid, claims).firestore();
}

const participants = [Users.Owner, Users.Collaborator];

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-wordplay',
        firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    });
});

beforeEach(async () => {
    // Rebuilt per test: several of these write, and a delete would otherwise
    // leave the next test with nothing to act on.
    await env.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        await db.doc(`projects/${Chat}`).set({
            owner: Users.Owner,
            collaborators: [Users.Collaborator],
            commenters: [],
            viewers: [],
            public: false,
            gallery: null,
            researchConsent: false,
        });
        for (const id of [Chat, Orphan])
            await db.doc(`chats/${id}`).set({
                v: 3,
                project: id,
                type: 'project',
                participants,
                messages: [
                    { id: 'm1', time: 1, creator: Users.Owner, text: 'hi' },
                ],
                moderation: {},
                unread: [],
            });
        // A how-to, its gallery, and the conversation about it. The chat's id is
        // the how-to's, which is what made it unreachable by the project-shaped
        // rule (#1353).
        await db.doc(`galleries/${HowToGallery}`).set({
            curators: [Users.Curator],
            creators: [Users.Collaborator],
            public: false,
        });
        await db.doc(`howtos/${HowToChat}`).set({
            galleryId: HowToGallery,
            creator: Users.Owner,
            collaborators: [Users.Collaborator],
            published: true,
            scopeOverwrite: false,
            isPublic: false,
        });
        await db.doc(`chats/${HowToChat}`).set({
            v: 3,
            project: HowToChat,
            type: 'howto',
            participants,
            messages: [{ id: 'm1', time: 1, creator: Users.Owner, text: 'hi' }],
            moderation: {},
            unread: [],
        });
        // A message kept as its own document, as new ones are.
        await db.doc(`chats/${Chat}/messages/s1`).set({
            id: 's1',
            time: 5,
            creator: Users.Owner,
            text: 'kept apart',
        });
        // A cached translation for each, plus one whose conversation is gone.
        for (const id of [Chat, Orphan, Gone])
            await db.doc(`chats/${id}/translations/es-MX`).set({ m1: 'hola' });
        await db.doc(`chats/${Gone}`).delete();
    });
});

afterAll(async () => {
    await env.cleanup();
});

describe('chats: participants take part, the project owner disposes', () => {
    it('a participant can read the conversation', async () => {
        await assertSucceeds(as(Users.Collaborator).doc(`chats/${Chat}`).get());
    });

    it('someone who is not a participant cannot', async () => {
        await assertFails(as(Users.Stranger).doc(`chats/${Chat}`).get());
    });

    it('a moderator gets no special access — a chat is not public content', async () => {
        await assertFails(
            as(Users.Mod, { mod: true }).doc(`chats/${Chat}`).get(),
        );
    });

    it('a participant can add a message', async () => {
        await assertSucceeds(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({
                    messages: [
                        { id: 'm1', time: 1, creator: Users.Owner, text: 'hi' },
                        {
                            id: 'm2',
                            time: 2,
                            creator: Users.Collaborator,
                            text: 'hello',
                        },
                    ],
                }),
        );
    });

    it('a participant can react to a message', async () => {
        // Reactions, reply parents, and code references all live inside the
        // message objects rather than in a map of their own, which is what lets
        // them exist without a rules change: `messages` is already a key a
        // participant may write. A reaction edits an element in place, so the
        // array is the same length, which the size guard below requires.
        await assertSucceeds(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({
                    messages: [
                        {
                            id: 'm1',
                            time: 1,
                            creator: Users.Owner,
                            text: 'hi',
                            reactions: { '👍': [Users.Collaborator] },
                        },
                    ],
                }),
        );
    });

    it('a stranger cannot react, however small the edit', async () => {
        await assertFails(
            as(Users.Stranger)
                .doc(`chats/${Chat}`)
                .update({
                    messages: [
                        {
                            id: 'm1',
                            time: 1,
                            creator: Users.Owner,
                            text: 'hi',
                            reactions: { '👍': [Users.Stranger] },
                        },
                    ],
                }),
        );
    });

    it('a participant cannot slip a decision in alongside a reaction', async () => {
        // The same guard as the message case below, checked here because a
        // reaction is the one edit that rewrites an existing message and so is
        // the natural place to try hiding something else.
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({
                    messages: [
                        {
                            id: 'm1',
                            time: 1,
                            creator: Users.Owner,
                            text: 'hi',
                            reactions: { '👍': [Users.Collaborator] },
                        },
                    ],
                    moderation: { m1: 'approved' },
                }),
        );
    });

    it('a participant cannot say who is in the conversation', async () => {
        // The list decides who may read the chat. A client notices it has
        // fallen behind the project; the syncChatParticipants callable writes it.
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({ participants: [...participants, Users.Stranger] }),
        );
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({ participants: [Users.Collaborator] }),
        );
    });

    it('a participant cannot decide about a message', async () => {
        // The reason `moderation` is a top-level map and not a field on each
        // message: before #938 a reported author could set their own message
        // back to `approved`, and no rule could reach inside the array to stop
        // them.
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({ moderation: { m1: 'approved' } }),
        );
    });

    it('nor slip a decision in alongside a legitimate message', async () => {
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({
                    messages: [
                        { id: 'm1', time: 1, creator: Users.Owner, text: 'hi' },
                        {
                            id: 'm2',
                            time: 2,
                            creator: Users.Collaborator,
                            text: 'hello',
                        },
                    ],
                    moderation: { m1: 'approved' },
                }),
        );
    });

    /**
     * #1349: what the client actually sent, and why it stopped working the
     * moment a moderator touched the conversation. The refusal is decided on
     * *values*, not on which keys a write mentions — for an update,
     * `request.resource.data` is the document as it would be afterward — so a
     * whole-document write is fine until the client's copy of a field it
     * doesn't own falls behind, and then it is refused every time.
     */
    describe('a whole-document write', () => {
        /** What the server does when a message is reported or decided:
         *  `report.ts` writes `pending`, `moderate.ts` writes the decision. */
        async function serverDecides() {
            await env.withSecurityRulesDisabled(async (context) => {
                await context
                    .firestore()
                    .doc(`chats/${Chat}`)
                    .update({ moderation: { m1: 'removed' } });
            });
        }

        const stale = {
            v: 3,
            project: Chat,
            type: 'project',
            participants,
            messages: [
                { id: 'm1', time: 1, creator: Users.Owner, text: 'hi' },
                { id: 'm2', time: 2, creator: Users.Collaborator, text: 'yo' },
            ],
            // What this client last saw, before the decision above.
            moderation: {},
            unread: [],
        };

        it('succeeds while nothing the client does not own has drifted', async () => {
            // Which is why the bug was intermittent, and why it was invisible
            // in a suite where nobody had ever moderated anything.
            await assertSucceeds(
                as(Users.Collaborator).doc(`chats/${Chat}`).set(stale),
            );
        });

        it('is refused once a moderator has touched the conversation', async () => {
            await serverDecides();
            await assertFails(
                as(Users.Collaborator).doc(`chats/${Chat}`).set(stale),
            );
        });

        it('but the narrow write the client now sends succeeds', async () => {
            await serverDecides();
            await assertSucceeds(
                as(Users.Collaborator).doc(`chats/${Chat}`).update({
                    messages: stale.messages,
                    unread: stale.unread,
                }),
            );
        });

        it('and the narrow write reaches a document still at an older version', async () => {
            // A pre-v3 chat is readable through upgradeChat but never bumped by
            // the server, so a full write's `v` 2 → 3 is itself an affected key
            // — which used to make every participant's replay impossible.
            await env.withSecurityRulesDisabled(async (context) => {
                await context
                    .firestore()
                    .doc(`chats/${Orphan}`)
                    .set({
                        v: 2,
                        project: Orphan,
                        type: 'project',
                        participants,
                        messages: [
                            {
                                id: 'm1',
                                time: 1,
                                creator: Users.Owner,
                                text: 'hi',
                            },
                        ],
                        unread: [],
                    });
            });

            await assertSucceeds(
                as(Users.Collaborator).doc(`chats/${Orphan}`).update({
                    messages: stale.messages,
                    unread: stale.unread,
                }),
            );
            await assertFails(
                as(Users.Collaborator)
                    .doc(`chats/${Orphan}`)
                    .set({ ...stale, project: Orphan }),
            );
        });
    });

    it('nor drop messages to erase the record', async () => {
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({ messages: [] }),
        );
    });

    it.skip('a participant cannot rewrite someone else’s message text', async () => {
        // Not closed, and not closable by a rule of this shape: an append-only
        // guard over `messages` would make soft-deleting your own message
        // inexpressible, and hasAll over an array that may approach 128KB
        // risks the rules expression limits. Messages as a subcollection is
        // the fix; skipped rather than deleted so the gap stays visible.
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({
                    messages: [
                        {
                            id: 'm1',
                            time: 1,
                            creator: Users.Owner,
                            text: 'words the owner never wrote',
                        },
                    ],
                }),
        );
    });

    it('the project owner can delete the chat, which is how deleting a project works', async () => {
        await assertSucceeds(as(Users.Owner).doc(`chats/${Chat}`).delete());
    });

    it('a collaborator cannot delete the conversation for everyone', async () => {
        await assertFails(as(Users.Collaborator).doc(`chats/${Chat}`).delete());
    });

    it('nor can a stranger, or a moderator', async () => {
        await assertFails(as(Users.Stranger).doc(`chats/${Chat}`).delete());
        await assertFails(
            as(Users.Mod, { mod: true }).doc(`chats/${Chat}`).delete(),
        );
    });

    it('a chat whose subject is gone cannot be deleted by anyone', async () => {
        // get() answers null for a missing document, so the rule denies rather
        // than erroring. Deleting the subject first is what keeps this from
        // being reachable — which is why both delete paths do it in that order.
        await assertFails(as(Users.Owner).doc(`chats/${Orphan}`).delete());
        await assertFails(
            as(Users.Collaborator).doc(`chats/${Orphan}`).delete(),
        );
    });

    it("a how-to's creator can delete the conversation about it", async () => {
        // The whole of #1353: this used to be denied for everyone, because the
        // rule read the chat's id as a project's and found nothing.
        await assertSucceeds(
            as(Users.Owner).doc(`chats/${HowToChat}`).delete(),
        );
    });

    it('so can a curator of the gallery it is in, who can delete the how-to', async () => {
        await assertSucceeds(
            as(Users.Curator).doc(`chats/${HowToChat}`).delete(),
        );
    });

    it('a collaborator on the how-to cannot, as on a project', async () => {
        // A collaborator may rewrite a how-to and not destroy it, and that holds
        // for the conversation about it — the same asymmetry the how-to delete
        // rule states.
        await assertFails(
            as(Users.Collaborator).doc(`chats/${HowToChat}`).delete(),
        );
    });

    it('nor a stranger, nor a moderator', async () => {
        // A moderator takes a how-to down by unpublishing it, which is what
        // `moderate.ts` does; a conversation is not public content.
        await assertFails(
            as(Users.Stranger).doc(`chats/${HowToChat}`).delete(),
        );
        await assertFails(
            as(Users.Mod, { mod: true }).doc(`chats/${HowToChat}`).delete(),
        );
    });

    it("a how-to's chat is not deletable by its project's owner", async () => {
        // The branch is on the chat's own `type`, so a how-to's chat is never
        // answered by the project question — there is no project with this id to
        // own, and inventing one must not open it.
        await env.withSecurityRulesDisabled(async (context) => {
            await context
                .firestore()
                .doc(`projects/${HowToChat}`)
                .set({ owner: Users.Stranger, collaborators: [] });
        });
        await assertFails(
            as(Users.Stranger).doc(`chats/${HowToChat}`).delete(),
        );
    });
});

describe('chat translations: the cache is as private as the conversation', () => {
    const cache = `chats/${Chat}/translations/es-MX`;

    it('a participant can read a language they have cached', async () => {
        await assertSucceeds(as(Users.Collaborator).doc(cache).get());
    });

    it('someone who is not a participant cannot', async () => {
        // The regression this whole subcollection exists for: cached under a
        // top-level id, the only rule expressible was "any signed-in account",
        // which made every translated message in every private conversation
        // readable by everyone.
        await assertFails(as(Users.Stranger).doc(cache).get());
    });

    it('a moderator gets no special access either', async () => {
        await assertFails(as(Users.Mod, { mod: true }).doc(cache).get());
    });

    it('a signed-out client cannot', async () => {
        await assertFails(
            env.unauthenticatedContext().firestore().doc(cache).get(),
        );
    });

    it('a participant can cache a translation, and a stranger cannot', async () => {
        await assertSucceeds(
            as(Users.Collaborator)
                .doc(cache)
                .set({ m2: 'mundo' }, { merge: true }),
        );
        await assertFails(
            as(Users.Stranger).doc(cache).set({ m2: 'mundo' }, { merge: true }),
        );
    });

    it('a participant can delete a language, though not the conversation', async () => {
        // Deliberately unlike the chat document, whose delete is the project
        // owner's: deleting your own message has to take its translations with
        // it, and only the person deleting is there to do it.
        await assertSucceeds(as(Users.Collaborator).doc(cache).delete());
    });

    it('listing every language a chat has cached is a participant’s', async () => {
        // Proves `list` as well as `get`, and that the rule's single get() of
        // the parent is cached across the documents it matches rather than
        // spending the per-query document-access budget.
        await assertSucceeds(
            as(Users.Collaborator)
                .collection(`chats/${Chat}/translations`)
                .get(),
        );
        await assertFails(
            as(Users.Stranger).collection(`chats/${Chat}/translations`).get(),
        );
    });

    it('access follows the live participant list, not a copy of it', async () => {
        await env.withSecurityRulesDisabled(async (context) => {
            await context
                .firestore()
                .doc(`chats/${Chat}`)
                .update({ participants: [Users.Owner] });
        });
        await assertFails(as(Users.Collaborator).doc(cache).get());
        await assertSucceeds(as(Users.Owner).doc(cache).get());
    });

    it('once the conversation is gone, its cache is unreachable by anyone', async () => {
        // This is what pins the ordering. Firestore does not delete a
        // subcollection with its parent, and this rule reads the parent for its
        // participant list — so nothing client-side can ever collect these.
        // The `chatDeleted` trigger, which bypasses rules, is the only thing
        // that can, and nobody may "simplify" it away.
        const orphaned = `chats/${Gone}/translations/es-MX`;
        for (const user of [Users.Owner, Users.Collaborator]) {
            await assertFails(as(user).doc(orphaned).get());
            await assertFails(as(user).doc(orphaned).delete());
        }
        await assertFails(as(Users.Mod, { mod: true }).doc(orphaned).get());
    });

    // eslint-disable-next-line vitest/no-disabled-tests
    it.skip('a participant cannot forge a translation of someone else’s message', async () => {
        // Open, and the same shape as a participant rewriting another's message
        // text: rules cannot type-check values across arbitrary map keys, so a
        // participant can write anything under any message id and it renders
        // beneath someone else's words as "the translation". Recorded rather
        // than left silent; the fix is the same subcollection move that message
        // text needs.
        await assertFails(
            as(Users.Collaborator)
                .doc(cache)
                .set({ m1: 'not what they said' }, { merge: true }),
        );
    });
});

describe('chats: started by someone who may take part, about something that exists', () => {
    /** A project with no conversation yet, and what a client sends to start one. */
    const Fresh = 'rulestest-chat-fresh';
    const FreshHowTo = 'rulestest-chat-fresh-howto';
    const starting = (id: string, uid: string, type: 'project' | 'howto') => ({
        v: 3,
        project: id,
        type,
        participants: [uid],
        messages: [],
        moderation: {},
        unread: [],
    });

    beforeEach(async () => {
        await env.withSecurityRulesDisabled(async (context) => {
            const db = context.firestore();
            await db.doc(`chats/${Fresh}`).delete();
            await db.doc(`chats/${FreshHowTo}`).delete();
            await db.doc(`projects/${Fresh}`).set({
                owner: Users.Owner,
                collaborators: [Users.Collaborator],
                commenters: [],
                viewers: [],
                public: true,
                gallery: HowToGallery,
            });
            await db.doc(`howtos/${FreshHowTo}`).set({
                galleryId: HowToGallery,
                creator: Users.Owner,
                collaborators: [],
                published: true,
                scopeOverwrite: false,
                isPublic: false,
            });
        });
    });

    it("a project's owner, collaborator and gallery curator can each start it", async () => {
        for (const uid of [Users.Owner, Users.Collaborator, Users.Curator]) {
            await assertSucceeds(
                as(uid)
                    .doc(`chats/${Fresh}`)
                    .set(starting(Fresh, uid, 'project')),
            );
            await env.withSecurityRulesDisabled((context) =>
                context.firestore().doc(`chats/${Fresh}`).delete(),
            );
        }
    });

    it('a stranger cannot take a public project’s conversation before its people do', async () => {
        await assertFails(
            as(Users.Stranger)
                .doc(`chats/${Fresh}`)
                .set(starting(Fresh, Users.Stranger, 'project')),
        );
    });

    // A new project reaches the cloud a moment after it is made, and its owner
    // may speak first. Nobody else can know its id, so the chat is theirs alone.
    it('a subject not saved yet can be talked about, but only alone', async () => {
        const unsaved = 'rulestest-chat-no-subject';
        await assertFails(
            as(Users.Owner)
                .doc(`chats/${unsaved}`)
                .set({
                    ...starting(unsaved, Users.Owner, 'project'),
                    participants: [Users.Owner, Users.Stranger],
                }),
        );
        await assertSucceeds(
            as(Users.Owner)
                .doc(`chats/${unsaved}`)
                .set(starting(unsaved, Users.Owner, 'project')),
        );
        await env.withSecurityRulesDisabled((context) =>
            context.firestore().doc(`chats/${unsaved}`).delete(),
        );
    });

    // A chat is found by its subject's id. Started as a how-to's under a
    // project's id, it passed as "not saved yet" and was the project's chat
    // from then on, which its own people could not read, replace or delete.
    it('nobody can take a subject’s conversation by calling it the other kind', async () => {
        await assertFails(
            as(Users.Stranger)
                .doc(`chats/${Fresh}`)
                .set(starting(Fresh, Users.Stranger, 'howto')),
        );
        await assertFails(
            as(Users.Stranger)
                .doc(`chats/${FreshHowTo}`)
                .set(starting(FreshHowTo, Users.Stranger, 'project')),
        );
    });

    it('it starts undecided, under its own id, with its starter in it', async () => {
        const chat = as(Users.Owner).doc(`chats/${Fresh}`);
        const good = starting(Fresh, Users.Owner, 'project');
        await assertFails(
            chat.set({ ...good, moderation: { m1: 'approved' } }),
        );
        await assertFails(chat.set({ ...good, project: Chat }));
        await assertFails(
            chat.set({ ...good, participants: [Users.Collaborator] }),
        );
    });

    it("a how-to's creator and its gallery's members can start its conversation", async () => {
        // Collaborator is a creator of the how-to's gallery in these fixtures.
        for (const uid of [Users.Owner, Users.Collaborator, Users.Curator]) {
            await assertSucceeds(
                as(uid)
                    .doc(`chats/${FreshHowTo}`)
                    .set(starting(FreshHowTo, uid, 'howto')),
            );
            await env.withSecurityRulesDisabled((context) =>
                context.firestore().doc(`chats/${FreshHowTo}`).delete(),
            );
        }
    });

    it('a stranger cannot start a how-to’s conversation', async () => {
        await assertFails(
            as(Users.Stranger)
                .doc(`chats/${FreshHowTo}`)
                .set(starting(FreshHowTo, Users.Stranger, 'howto')),
        );
    });
});

/**
 * A reader's place in each conversation is theirs alone. It is kept apart from
 * the chat so that reading rewrites nothing the other participants listen to.
 */
describe('what someone has read', () => {
    const mine = () => as(Users.Owner).doc(`chatReads/${Users.Owner}`);

    it('is written and read by them, a conversation at a time', async () => {
        await assertSucceeds(
            mine().set({ read: { [Chat]: 'm1' } }, { merge: true }),
        );
        await assertSucceeds(
            mine().set({ read: { [HowToChat]: 'm9' } }, { merge: true }),
        );
        await assertSucceeds(mine().get());
    });

    it('is neither read nor written by anyone else', async () => {
        const theirs = as(Users.Collaborator).doc(`chatReads/${Users.Owner}`);
        await assertFails(theirs.get());
        await assertFails(theirs.set({ read: { [Chat]: 'm1' } }));
    });

    it('holds nothing but the places', async () => {
        await assertFails(mine().set({ read: {}, anything: 'else' }));
        await assertFails(mine().set({ read: 'not a map' }));
    });

    it('is not written while acting for another creator', async () => {
        await assertFails(
            as(Users.Owner, { proxy: true })
                .doc(`chatReads/${Users.Owner}`)
                .set({ read: { [Chat]: 'm1' } }),
        );
    });

    it('marking a chat read no longer needs to touch the chat', async () => {
        // The old path still works for a tab on the previous deploy.
        await assertSucceeds(
            as(Users.Owner).doc(`chats/${Chat}`).update({ unread: [] }),
        );
    });
});

describe('a message of its own: held to its author, read by the conversation', () => {
    const message = (uid: string, id: string) =>
        as(uid).doc(`chats/${Chat}/messages/${id}`);
    const said = (uid: string, id: string, extra = {}) => ({
        id,
        time: 9,
        creator: uid,
        text: 'hello',
        ...extra,
    });

    it('is read by a participant, alone or in a page, and by nobody else', async () => {
        await assertSucceeds(message(Users.Collaborator, 's1').get());
        await assertSucceeds(
            as(Users.Collaborator)
                .collection(`chats/${Chat}/messages`)
                .orderBy('time', 'desc')
                .limit(50)
                .get(),
        );
        await assertFails(message(Users.Stranger, 's1').get());
        await assertFails(message(Users.Mod, 's1').get());
        await assertFails(
            as(Users.Stranger).collection(`chats/${Chat}/messages`).get(),
        );
    });

    it('is sent by a participant as themselves, under its own id', async () => {
        await assertSucceeds(
            message(Users.Collaborator, 's2').set(
                said(Users.Collaborator, 's2'),
            ),
        );
        // As someone else, under another id, or from outside the conversation.
        await assertFails(
            message(Users.Collaborator, 's3').set(said(Users.Owner, 's3')),
        );
        await assertFails(
            message(Users.Collaborator, 's4').set(
                said(Users.Collaborator, 'other'),
            ),
        );
        await assertFails(
            message(Users.Stranger, 's5').set(said(Users.Stranger, 's5')),
        );
    });

    it('is refused when too long, or sent with reactions already on it', async () => {
        await assertFails(
            message(Users.Owner, 's6').set(
                said(Users.Owner, 's6', { text: 'x'.repeat(16385) }),
            ),
        );
        await assertFails(
            message(Users.Owner, 's7').set(
                said(Users.Owner, 's7', {
                    reactions: { [Users.Collaborator]: ['👍'] },
                }),
            ),
        );
    });

    it('lets its author take its words away, and nobody put words in', async () => {
        // The hole the array left open: someone else's words, rewritten.
        await assertFails(
            message(Users.Collaborator, 's1').update({
                text: 'not what I said',
            }),
        );
        await assertFails(
            message(Users.Collaborator, 's1').update({ text: null }),
        );
        // Its author may not reword it either: restoring a held message's
        // words is the server's, and a rule cannot tell the two apart.
        await assertFails(
            message(Users.Owner, 's1').update({ text: 'reworded' }),
        );
        await assertFails(
            message(Users.Owner, 's1').update({ text: null, time: 1 }),
        );
        await assertSucceeds(message(Users.Owner, 's1').update({ text: null }));
    });

    it('lets each participant change their own reactions and no one else’s', async () => {
        await assertSucceeds(
            message(Users.Collaborator, 's1').update({
                reactions: { [Users.Collaborator]: ['👍'] },
            }),
        );
        await assertFails(
            message(Users.Collaborator, 's1').update({
                reactions: {
                    [Users.Collaborator]: ['👍'],
                    [Users.Owner]: ['👎'],
                },
            }),
        );
        await assertFails(
            message(Users.Stranger, 's1').update({
                reactions: { [Users.Stranger]: ['👍'] },
            }),
        );
        await assertFails(
            message(Users.Collaborator, 's1').update({
                reactions: {
                    [Users.Collaborator]: Array.from({ length: 13 }, String),
                },
            }),
        );
    });

    // Every reader parses a message, so one person's key holding anything
    // but a short list of short strings would hide the message from all.
    it('takes only a short list of short strings as someone’s reactions', async () => {
        for (const reactions of [
            'x',
            { a: 1 },
            [1, 2],
            [{ emoji: '👍' }],
            ['x'.repeat(65)],
        ])
            await assertFails(
                message(Users.Collaborator, 's1').update({
                    reactions: { [Users.Collaborator]: reactions },
                }),
            );
        await assertSucceeds(
            message(Users.Collaborator, 's1').update({
                reactions: { [Users.Collaborator]: ['👍', '🧑‍🤝‍🧑'] },
            }),
        );
        await assertSucceeds(
            message(Users.Collaborator, 's1').update({
                reactions: { [Users.Collaborator]: [] },
            }),
        );
    });

    it('is deleted by no client, its author included', async () => {
        await assertFails(message(Users.Owner, 's1').delete());
    });

    it('is named as the latest only by whoever sent it, in the write that sends it', async () => {
        const send = (uid: string, id: string, latest: object) => {
            const db = as(uid);
            const batch = db.batch();
            batch.set(db.doc(`chats/${Chat}/messages/${id}`), said(uid, id));
            batch.update(db.doc(`chats/${Chat}`), { latest, unread: [] });
            return batch.commit();
        };
        await assertSucceeds(
            send(Users.Collaborator, 's8', {
                id: 's8',
                time: 9,
                creator: Users.Collaborator,
            }),
        );
        // Someone else's message, a message that does not exist, a time the
        // message does not have, or a field more.
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({
                    latest: { id: 's1', time: 5, creator: Users.Collaborator },
                }),
        );
        await assertFails(
            as(Users.Collaborator)
                .doc(`chats/${Chat}`)
                .update({
                    latest: {
                        id: 'none',
                        time: 9,
                        creator: Users.Collaborator,
                    },
                }),
        );
        await assertFails(
            send(Users.Collaborator, 's9', {
                id: 's9',
                time: 99,
                creator: Users.Collaborator,
            }),
        );
        await assertFails(
            send(Users.Collaborator, 's10', {
                id: 's10',
                time: 9,
                creator: Users.Collaborator,
                more: true,
            }),
        );
    });

    it('starts a conversation, written with the chat that holds it', async () => {
        const fresh = 'rulestest-chat-fresh';
        const db = as(Users.Owner);
        const batch = db.batch();
        batch.set(db.doc(`chats/${fresh}`), {
            v: 3,
            project: fresh,
            type: 'project',
            participants: [Users.Owner],
            messages: [],
            moderation: {},
            unread: [],
            latest: { id: 'first', time: 9, creator: Users.Owner },
        });
        batch.set(
            db.doc(`chats/${fresh}/messages/first`),
            said(Users.Owner, 'first'),
        );
        await assertSucceeds(batch.commit());
    });
});
