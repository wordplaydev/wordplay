/**
 * Security-rules tests for `projectcards`, run against the Firestore emulator
 * via `npm run test:rules`.
 *
 * The invariant under test: a card is read by exactly the people its project
 * is, and can never say more about who that is than the project does once the
 * write lands. Lists of projects read cards instead of projects, so a card
 * that disagreed would show a project to someone who may not open it.
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const Gallery = 'cardtest-gallery';
const PublicGallery = 'cardtest-gallery-public';

const Projects = {
    /** Private, in the class gallery. */
    InGallery: 'cardtest-project-in-gallery',
    /** Private, in no gallery. */
    Private: 'cardtest-project-private',
    /** Public, in no gallery. */
    Public: 'cardtest-project-public',
    /** Stored before commenters, viewers and restrictedGallery existed. */
    Legacy: 'cardtest-project-legacy',
    /** Has no card yet, as every project does before the backfill. */
    Cardless: 'cardtest-project-cardless',
};

const Users = {
    Owner: 'cardtest-owner',
    Collaborator: 'cardtest-collaborator',
    Curator: 'cardtest-curator',
    Classmate: 'cardtest-classmate',
    Stranger: 'cardtest-stranger',
    Mod: 'cardtest-mod',
};

const Flags = {
    dehumanization: null,
    violence: null,
    disclosure: null,
    misinformation: null,
};

/** The fields a card shares with its project, as each fixture stores them. */
function shared(overrides: Record<string, unknown> = {}) {
    return {
        owner: Users.Owner,
        collaborators: [Users.Collaborator],
        commenters: [],
        viewers: [],
        gallery: null,
        restrictedGallery: false,
        public: false,
        flags: Flags,
        ...overrides,
    };
}

const Fixtures: Record<string, Record<string, unknown>> = {
    [Projects.InGallery]: shared({ gallery: Gallery }),
    [Projects.Private]: shared(),
    [Projects.Public]: shared({ public: true }),
    [Projects.Cardless]: shared({ gallery: Gallery }),
};

let env: RulesTestEnvironment;

function as(uid: string | null) {
    if (uid === null) return env.unauthenticatedContext().firestore();
    if (uid === Users.Mod)
        return env.authenticatedContext(uid, { mod: true }).firestore();
    return env.authenticatedContext(uid).firestore();
}

function card(uid: string | null, project: string) {
    return as(uid).doc(`projectcards/${project}`);
}

/** What a client sends for a card: the shared fields and what a tile shows. */
function cardFor(project: string, overrides: Record<string, unknown> = {}) {
    return {
        v: 1,
        id: project,
        name: 'a project',
        listed: true,
        archived: false,
        remixOf: null,
        timestamp: 1,
        ...Fixtures[project],
        ...overrides,
    };
}

async function seed() {
    await env.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        await db.doc(`galleries/${Gallery}`).set({
            public: false,
            curators: [Users.Curator],
            creators: [Users.Classmate, Users.Owner],
        });
        await db.doc(`galleries/${PublicGallery}`).set({
            public: true,
            curators: [Users.Curator],
            creators: [],
        });
        for (const [id, fields] of Object.entries(Fixtures)) {
            await db
                .doc(`projects/${id}`)
                .set({ ...fields, researchConsent: false });
            if (id !== Projects.Cardless)
                await db.doc(`projectcards/${id}`).set(cardFor(id));
        }
        await db.doc(`projects/${Projects.Legacy}`).set({
            owner: Users.Owner,
            collaborators: [],
            public: false,
            gallery: null,
        });
        await db.doc(`projectcards/${Projects.Cardless}`).delete();
        await db.doc(`projectcards/${Projects.Legacy}`).delete();
    });
}

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-wordplay',
        firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    });
});

beforeEach(seed);

afterAll(async () => {
    await env.cleanup();
});

describe('a card is read by whoever may read its project', () => {
    it('lets anyone read a public card, signed in or not', async () => {
        await assertSucceeds(card(null, Projects.Public).get());
        await assertSucceeds(card(Users.Stranger, Projects.Public).get());
    });

    it('keeps a private card from a stranger and a signed-out visitor', async () => {
        await assertFails(card(null, Projects.Private).get());
        await assertFails(card(Users.Stranger, Projects.Private).get());
        await assertFails(card(Users.Curator, Projects.Private).get());
    });

    it('lets its owner, a collaborator and a moderator read it', async () => {
        for (const uid of [Users.Owner, Users.Collaborator, Users.Mod])
            await assertSucceeds(card(uid, Projects.Private).get());
    });

    it('lets a gallery’s members read a card in it, and nobody outside', async () => {
        await assertSucceeds(card(Users.Curator, Projects.InGallery).get());
        await assertSucceeds(card(Users.Classmate, Projects.InGallery).get());
        await assertFails(card(Users.Stranger, Projects.InGallery).get());
    });

    it('answers the queries a list and the session check make', async () => {
        await assertSucceeds(
            as(Users.Curator)
                .collection('projectcards')
                .where('gallery', 'in', [Gallery])
                .get(),
        );
        await assertSucceeds(
            as(Users.Owner)
                .collection('projectcards')
                .where('owner', '==', Users.Owner)
                .get(),
        );
        await assertSucceeds(
            as(Users.Collaborator)
                .collection('projectcards')
                .where('collaborators', 'array-contains', Users.Collaborator)
                .get(),
        );
        await assertFails(
            as(Users.Stranger)
                .collection('projectcards')
                .where('gallery', 'in', [Gallery])
                .get(),
        );
    });

    it('answers each kind of reader the question a gallery page asks for them', async () => {
        const cards = (uid: string | null) =>
            as(uid).collection('projectcards').where('gallery', '==', Gallery);
        // A curator reads every card in the gallery.
        await assertSucceeds(cards(Users.Curator).get());
        // A member asks only for the ones their owners have not restricted,
        // and may not ask for all of them.
        await assertSucceeds(
            cards(Users.Classmate)
                .where('restrictedGallery', '==', false)
                .get(),
        );
        // A visitor asks only for public ones, and may not ask for more.
        await assertSucceeds(cards(null).where('public', '==', true).get());
        await assertFails(cards(null).get());
        await assertFails(
            cards(Users.Stranger).where('restrictedGallery', '==', false).get(),
        );
    });

    it('grants nothing by a field a card does not have', async () => {
        await env.withSecurityRulesDisabled((context) =>
            context
                .firestore()
                .doc(`projectcards/${Projects.Cardless}`)
                .set({ gallery: null }),
        );
        await assertFails(card(Users.Owner, Projects.Cardless).get());
        await assertFails(card(Users.Curator, Projects.Cardless).get());
    });
});

describe('a card may only say what its project says', () => {
    it('lets the owner and a collaborator write one that agrees', async () => {
        for (const uid of [Users.Owner, Users.Collaborator])
            await assertSucceeds(
                card(uid, Projects.Private).set(
                    cardFor(Projects.Private, { name: 'renamed' }),
                ),
            );
        await assertSucceeds(
            card(Users.Owner, Projects.Cardless).set(
                cardFor(Projects.Cardless),
            ),
        );
    });

    it('refuses one that disagrees on anything that decides who sees it', async () => {
        for (const lie of [
            { public: true },
            { gallery: PublicGallery },
            { owner: Users.Stranger },
            { collaborators: [Users.Collaborator, Users.Stranger] },
            { commenters: [Users.Stranger] },
            { viewers: [Users.Stranger] },
            { restrictedGallery: true },
            { flags: { ...Flags, violence: false } },
        ])
            await assertFails(
                card(Users.Owner, Projects.Private).set(
                    cardFor(Projects.Private, lie),
                ),
            );
    });

    it('refuses a card for someone else’s project, and for no project', async () => {
        await assertFails(
            // Changed in some way: writing a card exactly as it stands
            // changes nothing, and is nobody's to refuse.
            card(Users.Stranger, Projects.Private).set(
                cardFor(Projects.Private, { name: 'theirs' }),
            ),
        );
        await assertFails(
            card(Users.Curator, Projects.InGallery).set(
                cardFor(Projects.InGallery, { name: 'renamed' }),
            ),
        );
        await assertFails(
            card(Users.Owner, 'cardtest-no-such-project').set(
                cardFor(Projects.Private, { id: 'cardtest-no-such-project' }),
            ),
        );
    });

    it('holds a card to the project as the same batch leaves it', async () => {
        const db = as(Users.Owner);
        const together = db.batch();
        together.update(db.doc(`projects/${Projects.Private}`), {
            public: true,
        });
        together.set(
            db.doc(`projectcards/${Projects.Private}`),
            cardFor(Projects.Private, { public: true }),
        );
        await assertSucceeds(together.commit());

        // And not to the project as it was: the card cannot stay behind.
        const stale = db.batch();
        stale.update(db.doc(`projects/${Projects.Private}`), { public: false });
        stale.set(
            db.doc(`projectcards/${Projects.Private}`),
            cardFor(Projects.Private, { public: true }),
        );
        await assertFails(stale.commit());
    });

    it('takes an older project’s missing fields as their defaults', async () => {
        const legacy = {
            owner: Users.Owner,
            collaborators: [],
            commenters: [],
            viewers: [],
            gallery: null,
            restrictedGallery: false,
            public: false,
        };
        // The document has no flags at all, so a card may not claim any.
        await assertFails(
            card(Users.Owner, Projects.Legacy).set(
                cardFor(Projects.Private, {
                    ...legacy,
                    id: Projects.Legacy,
                }),
            ),
        );
        await assertSucceeds(
            card(Users.Owner, Projects.Legacy).set(
                cardFor(Projects.Private, {
                    ...legacy,
                    id: Projects.Legacy,
                    flags: {},
                }),
            ),
        );
        await assertFails(
            card(Users.Owner, Projects.Legacy).set(
                cardFor(Projects.Private, {
                    ...legacy,
                    id: Projects.Legacy,
                    flags: {},
                    viewers: [Users.Stranger],
                }),
            ),
        );
    });
});

describe('a curator says only that a project left the gallery', () => {
    function removal(uid: string, project: string) {
        const db = as(uid);
        const batch = db.batch();
        batch.update(db.doc(`projects/${project}`), {
            gallery: null,
            stamps: { lamport: 1, fields: {} },
            timestamp: 2,
        });
        batch.set(
            db.doc(`projectcards/${project}`),
            { gallery: null },
            { merge: true },
        );
        return batch.commit();
    }

    it('with the project’s own removal, whether or not it has a card', async () => {
        await assertSucceeds(removal(Users.Curator, Projects.InGallery));
        await assertSucceeds(removal(Users.Curator, Projects.Cardless));
    });

    // A card left saying "no gallery" by a tab that shared the project
    // without writing one: the removal changes nothing on it, and must not
    // be refused for that.
    it('even when its card already says so', async () => {
        await env.withSecurityRulesDisabled((context) =>
            context
                .firestore()
                .doc(`projectcards/${Projects.InGallery}`)
                .set({ gallery: null }, { merge: true }),
        );
        await assertSucceeds(removal(Users.Curator, Projects.InGallery));
    });

    it('and not while the project is still in it, or with anything else', async () => {
        await assertFails(
            card(Users.Curator, Projects.InGallery).set(
                { gallery: null },
                { merge: true },
            ),
        );
        const db = as(Users.Curator);
        const more = db.batch();
        more.update(db.doc(`projects/${Projects.InGallery}`), {
            gallery: null,
            stamps: { lamport: 1, fields: {} },
            timestamp: 2,
        });
        more.set(
            db.doc(`projectcards/${Projects.InGallery}`),
            { gallery: null, name: 'renamed' },
            { merge: true },
        );
        await assertFails(more.commit());
    });
});

describe('a card goes when its project does', () => {
    it('in the batch that deletes the project, by its owner', async () => {
        const db = as(Users.Owner);
        const batch = db.batch();
        batch.delete(db.doc(`projects/${Projects.Private}`));
        batch.delete(db.doc(`projectcards/${Projects.Private}`));
        await assertSucceeds(batch.commit());
    });

    it('and not while the project exists, or by anyone else', async () => {
        await assertFails(card(Users.Owner, Projects.Private).delete());
        const db = as(Users.Collaborator);
        await env.withSecurityRulesDisabled((context) =>
            context.firestore().doc(`projects/${Projects.Private}`).delete(),
        );
        await assertFails(db.doc(`projectcards/${Projects.Private}`).delete());
        await assertSucceeds(card(Users.Owner, Projects.Private).delete());
    });

    it('lets a project with no card be deleted in the same batch', async () => {
        const db = as(Users.Owner);
        const batch = db.batch();
        batch.delete(db.doc(`projects/${Projects.Cardless}`));
        batch.delete(db.doc(`projectcards/${Projects.Cardless}`));
        await assertSucceeds(batch.commit());
    });

    it('and one whose card holds only what a curator left on it', async () => {
        await env.withSecurityRulesDisabled((context) =>
            context
                .firestore()
                .doc(`projectcards/${Projects.Cardless}`)
                .set({ gallery: null }),
        );
        // Not while its project exists, by anyone.
        await assertFails(card(Users.Stranger, Projects.Cardless).delete());
        const db = as(Users.Owner);
        const batch = db.batch();
        batch.delete(db.doc(`projects/${Projects.Cardless}`));
        batch.delete(db.doc(`projectcards/${Projects.Cardless}`));
        await assertSucceeds(batch.commit());
    });
});
