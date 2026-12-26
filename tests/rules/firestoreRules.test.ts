/**
 * Security-rules tests for the `projects` collection and its `updates` and
 * `presence` subcollections, run against the Firestore emulator via
 * `npm run test:rules`.
 *
 * The invariant under test: subcollection read access is exactly parent
 * project read access (`canReadProject`), so gallery curators, gallery
 * creators, and viewers of public projects can follow the live collaboration
 * state of any project they can open — while write access stays limited to
 * those who can edit (owner and collaborators). A gallery's curator reads and
 * comments, and may take a project out of the gallery, and nothing else.
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { afterAll, beforeAll, describe, it } from 'vitest';

/** All docs live under these fixture IDs, seeded once with rules disabled. */
const Galleries = {
    Unrestricted: 'rulestest-gallery-unrestricted',
    Restricted: 'rulestest-gallery-restricted',
    Public: 'rulestest-gallery-public',
    Other: 'rulestest-gallery-other',
};

const Projects = {
    /** In Unrestricted gallery, restrictedGallery false. */
    Unrestricted: 'rulestest-project-unrestricted',
    /** In Restricted gallery, restrictedGallery true. */
    Restricted: 'rulestest-project-restricted',
    /** Public, in no gallery. */
    Public: 'rulestest-project-public',
    /** In Other gallery, which none of the test users curate. */
    OtherGallery: 'rulestest-project-other-gallery',
};

const Characters = {
    /** Owned, private, one collaborator, in no gallery. */
    Private: 'rulestest-character-private',
    /** Private, in the Unrestricted gallery. */
    InGallery: 'rulestest-character-in-gallery',
    /** Private, in the Public gallery. */
    InPublicGallery: 'rulestest-character-in-public-gallery',
    /** Public, in no gallery. */
    Public: 'rulestest-character-public',
    /** Private, with no `gallery` key at all — the shape stored before #822. */
    Legacy: 'rulestest-character-legacy',
};

const Users = {
    Owner: 'rulestest-owner',
    Collaborator: 'rulestest-collaborator',
    Commenter: 'rulestest-commenter',
    Viewer: 'rulestest-viewer',
    /** Curator of Unrestricted, Restricted, and Public galleries. */
    Curator: 'rulestest-curator',
    /** Creator (classmate) in the Unrestricted and Restricted galleries. */
    Classmate: 'rulestest-classmate',
    Stranger: 'rulestest-stranger',
    Mod: 'rulestest-mod',
    OtherCurator: 'rulestest-other-curator',
    /** A superuser: `admin` implies `mod`, so they reach everything Mod does
     *  while holding no `mod` claim of their own. */
    Admin: 'rulestest-admin',
    /** A superuser who has also lost public sharing. `admin` deliberately does
     *  not imply the absence of `banned`. */
    BannedAdmin: 'rulestest-banned-admin',
};

let env: RulesTestEnvironment;

/** A firestore client authenticated as the given user, or anonymous. */
function as(uid: string | null) {
    if (uid === null) return env.unauthenticatedContext().firestore();
    if (uid === Users.Mod)
        return env.authenticatedContext(uid, { mod: true }).firestore();
    if (uid === Users.Admin)
        return env.authenticatedContext(uid, { admin: true }).firestore();
    if (uid === Users.BannedAdmin)
        return env
            .authenticatedContext(uid, { admin: true, banned: true })
            .firestore();
    return env.authenticatedContext(uid).firestore();
}

function projectDoc(uid: string | null, project: string) {
    return as(uid).doc(`projects/${project}`);
}

function subDoc(uid: string | null, project: string, sub: string, id: string) {
    return as(uid).doc(`projects/${project}/${sub}/${id}`);
}

function characterDoc(uid: string | null, character: string) {
    return as(uid).doc(`characters/${character}`);
}

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-wordplay',
        firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    });
    await env.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        // Galleries: real gallery docs always carry public/curators/creators,
        // and galleryGrantsRead reads them unguarded, so seed all three.
        await db.doc(`galleries/${Galleries.Unrestricted}`).set({
            public: false,
            curators: [Users.Curator],
            creators: [Users.Classmate],
        });
        await db.doc(`galleries/${Galleries.Restricted}`).set({
            public: false,
            curators: [Users.Curator],
            creators: [Users.Classmate],
        });
        await db.doc(`galleries/${Galleries.Public}`).set({
            public: true,
            curators: [Users.Curator],
            creators: [],
        });
        await db.doc(`galleries/${Galleries.Other}`).set({
            public: false,
            curators: [Users.OtherCurator],
            creators: [],
        });
        // Projects, each with one update and one presence doc.
        const roles = {
            owner: Users.Owner,
            collaborators: [Users.Collaborator],
            commenters: [Users.Commenter],
            viewers: [Users.Viewer],
            // Every v10 doc carries this, and the rule that protects it reads
            // both sides, so the fixtures have to carry it too.
            researchConsent: false,
        };
        await db.doc(`projects/${Projects.Unrestricted}`).set({
            ...roles,
            public: false,
            gallery: Galleries.Unrestricted,
            restrictedGallery: false,
        });
        await db.doc(`projects/${Projects.Restricted}`).set({
            ...roles,
            public: false,
            gallery: Galleries.Restricted,
            restrictedGallery: true,
        });
        await db.doc(`projects/${Projects.Public}`).set({
            ...roles,
            public: true,
            gallery: null,
        });
        await db.doc(`projects/${Projects.OtherGallery}`).set({
            owner: Users.Stranger,
            collaborators: [],
            commenters: [],
            viewers: [],
            public: false,
            gallery: Galleries.Other,
            restrictedGallery: false,
        });
        // Characters (#822). The Legacy one deliberately has no `gallery`
        // key, so the read rule's `in` guard is exercised.
        const owned = { owner: Users.Owner, collaborators: [] as string[] };
        await db.doc(`characters/${Characters.Private}`).set({
            ...owned,
            collaborators: [Users.Collaborator],
            public: false,
            gallery: null,
        });
        await db.doc(`characters/${Characters.InGallery}`).set({
            ...owned,
            public: false,
            gallery: Galleries.Unrestricted,
        });
        await db.doc(`characters/${Characters.InPublicGallery}`).set({
            ...owned,
            public: false,
            gallery: Galleries.Public,
        });
        await db.doc(`characters/${Characters.Public}`).set({
            ...owned,
            public: true,
            gallery: null,
        });
        await db
            .doc(`characters/${Characters.Legacy}`)
            .set({ ...owned, public: false });
        for (const project of Object.values(Projects)) {
            await db
                .doc(`projects/${project}/updates/update1`)
                .set({ writer: 'w1', update: 'AAAA' });
            await db
                .doc(`projects/${project}/presence/client1`)
                .set({ userID: Users.Owner, lastSeen: 0 });
        }
    });
});

afterAll(async () => {
    await env.cleanup();
});

describe('project doc read (regression matrix for the canReadProject refactor)', () => {
    it('public project readable by everyone including signed-out', async () => {
        for (const uid of [...Object.values(Users), null])
            await assertSucceeds(projectDoc(uid, Projects.Public).get());
    });
    it('unrestricted gallery project readable by all roles with access', async () => {
        for (const uid of [
            Users.Owner,
            Users.Collaborator,
            Users.Commenter,
            Users.Viewer,
            Users.Curator,
            Users.Classmate,
            Users.Mod,
        ])
            await assertSucceeds(projectDoc(uid, Projects.Unrestricted).get());
    });
    it('unrestricted gallery project not readable by stranger or signed-out', async () => {
        await assertFails(
            projectDoc(Users.Stranger, Projects.Unrestricted).get(),
        );
        await assertFails(projectDoc(null, Projects.Unrestricted).get());
    });
    it('restricted project readable by curator but not gallery classmate', async () => {
        await assertSucceeds(
            projectDoc(Users.Curator, Projects.Restricted).get(),
        );
        await assertFails(
            projectDoc(Users.Classmate, Projects.Restricted).get(),
        );
    });
    // A query is judged once, by its constraints, with every other field
    // unknown. A rule that grants on a field being absent grants an unfiltered
    // query, which then returns the restricted projects too.
    it('a classmate’s query must leave restricted projects out, and a curator’s need not', async () => {
        const inGallery = (uid: string) =>
            as(uid)
                .collection('projects')
                .where('gallery', '==', Galleries.Restricted);
        await assertFails(inGallery(Users.Classmate).get());
        await assertFails(
            inGallery(Users.Classmate)
                .where('restrictedGallery', '==', true)
                .get(),
        );
        await assertSucceeds(
            inGallery(Users.Classmate)
                .where('restrictedGallery', '==', false)
                .get(),
        );
        await assertSucceeds(inGallery(Users.Curator).get());
    });
    it('curator cannot read a project in a gallery they do not curate', async () => {
        await assertFails(
            projectDoc(Users.Curator, Projects.OtherGallery).get(),
        );
    });
});

for (const sub of ['updates', 'presence']) {
    describe(`${sub} read follows parent project read access`, () => {
        it(`curator reads ${sub} of unrestricted and restricted projects in their gallery`, async () => {
            await assertSucceeds(
                subDoc(
                    Users.Curator,
                    Projects.Unrestricted,
                    sub,
                    sub === 'updates' ? 'update1' : 'client1',
                ).get(),
            );
            await assertSucceeds(
                subDoc(
                    Users.Curator,
                    Projects.Restricted,
                    sub,
                    sub === 'updates' ? 'update1' : 'client1',
                ).get(),
            );
        });
        it(`curator cannot read ${sub} of a project in a gallery they do not curate`, async () => {
            await assertFails(
                subDoc(
                    Users.Curator,
                    Projects.OtherGallery,
                    sub,
                    sub === 'updates' ? 'update1' : 'client1',
                ).get(),
            );
        });
        it(`gallery classmate reads ${sub} of unrestricted but not restricted projects`, async () => {
            await assertSucceeds(
                subDoc(
                    Users.Classmate,
                    Projects.Unrestricted,
                    sub,
                    sub === 'updates' ? 'update1' : 'client1',
                ).get(),
            );
            await assertFails(
                subDoc(
                    Users.Classmate,
                    Projects.Restricted,
                    sub,
                    sub === 'updates' ? 'update1' : 'client1',
                ).get(),
            );
        });
        it(`stranger and signed-out read ${sub} of a public project only`, async () => {
            for (const uid of [Users.Stranger, null]) {
                await assertSucceeds(
                    subDoc(
                        uid,
                        Projects.Public,
                        sub,
                        sub === 'updates' ? 'update1' : 'client1',
                    ).get(),
                );
                await assertFails(
                    subDoc(
                        uid,
                        Projects.Unrestricted,
                        sub,
                        sub === 'updates' ? 'update1' : 'client1',
                    ).get(),
                );
            }
        });
        it(`owner, collaborator, commenter, viewer, and mod read ${sub} (regression)`, async () => {
            for (const uid of [
                Users.Owner,
                Users.Collaborator,
                Users.Commenter,
                Users.Viewer,
                Users.Mod,
            ])
                await assertSucceeds(
                    subDoc(
                        uid,
                        Projects.Unrestricted,
                        sub,
                        sub === 'updates' ? 'update1' : 'client1',
                    ).get(),
                );
        });
        it(`${sub} can be listed by a curator (collection query, not just get)`, async () => {
            await assertSucceeds(
                as(Users.Curator)
                    .collection(`projects/${Projects.Unrestricted}/${sub}`)
                    .get(),
            );
        });
    });
}

describe("research consent is the owner's alone to change", () => {
    // #922. Collaborators, curators, and moderators can all update a project
    // doc for other reasons. Consent permits Wordplay to show *the owner's*
    // work, so none of them may flip it — while their other edits must keep
    // working, or the clause would have broken ordinary collaboration.
    it('the owner can turn research consent on and off', async () => {
        await assertSucceeds(
            projectDoc(Users.Owner, Projects.Unrestricted).update({
                researchConsent: true,
            }),
        );
        await assertSucceeds(
            projectDoc(Users.Owner, Projects.Unrestricted).update({
                researchConsent: false,
            }),
        );
    });

    it('a collaborator, curator, and moderator cannot change it', async () => {
        for (const uid of [Users.Collaborator, Users.Curator, Users.Mod])
            await assertFails(
                projectDoc(uid, Projects.Unrestricted).update({
                    researchConsent: true,
                }),
            );
    });

    it('their other edits still succeed', async () => {
        for (const uid of [Users.Collaborator, Users.Mod])
            await assertSucceeds(
                projectDoc(uid, Projects.Unrestricted).update({
                    timestamp: 1,
                }),
            );
    });
});

describe('a document missing a field is still writable', () => {
    // Reading a property that isn't on the document is a hard CEL evaluation
    // error, not a null — and it fails closed, so one unguarded access in a
    // helper blocks every save of a document that predates the field. That is
    // what canReadProject's `'X' in data` guards are for, and what the
    // ownership and consent clauses were missing: five of a creator's own
    // projects stopped saving with "Property owner is undefined on object".
    const runID = Date.now().toString(36);

    it('a project with no owner field can still be updated by a collaborator', async () => {
        const id = `rulestest-no-owner-${runID}`;
        await env.withSecurityRulesDisabled(async (context) => {
            await context
                .firestore()
                .doc(`projects/${id}`)
                .set({
                    collaborators: [Users.Collaborator],
                    commenters: [],
                    viewers: [],
                    public: false,
                    gallery: null,
                });
        });
        await assertSucceeds(
            projectDoc(Users.Collaborator, id).update({ timestamp: 1 }),
        );
    });

    it('a project with no public field can still be updated', async () => {
        const id = `rulestest-no-public-${runID}`;
        await env.withSecurityRulesDisabled(async (context) => {
            await context.firestore().doc(`projects/${id}`).set({
                owner: Users.Owner,
                collaborators: [],
                commenters: [],
                viewers: [],
                gallery: null,
            });
        });
        await assertSucceeds(
            projectDoc(Users.Owner, id).update({ timestamp: 1 }),
        );
    });

    it('a project predating research consent can still be updated by a collaborator', async () => {
        const id = `rulestest-no-consent-${runID}`;
        await env.withSecurityRulesDisabled(async (context) => {
            await context
                .firestore()
                .doc(`projects/${id}`)
                .set({
                    owner: Users.Owner,
                    collaborators: [Users.Collaborator],
                    commenters: [],
                    viewers: [],
                    public: false,
                    gallery: null,
                });
        });
        await assertSucceeds(
            projectDoc(Users.Collaborator, id).update({ timestamp: 1 }),
        );
    });

    it('but a collaborator still cannot consent on a document predating the field', async () => {
        // The guard that lets a legacy document be saved must not also hand
        // away the decision it guards: absent-means-allow passed the whole
        // write, so anyone who could update the doc could consent for the owner.
        const id = `rulestest-no-consent-set-${runID}`;
        await env.withSecurityRulesDisabled(async (context) => {
            await context
                .firestore()
                .doc(`projects/${id}`)
                .set({
                    owner: Users.Owner,
                    collaborators: [Users.Collaborator],
                    commenters: [],
                    viewers: [],
                    public: false,
                    gallery: null,
                });
        });
        await assertFails(
            projectDoc(Users.Collaborator, id).update({
                researchConsent: true,
            }),
        );
        // The owner still can, and a collaborator may still save it as false.
        await assertSucceeds(
            projectDoc(Users.Collaborator, id).update({
                researchConsent: false,
            }),
        );
    });
});

describe('ownership can only be handed over by the owner', () => {
    // #189. A transfer is an ordinary project update performed by the current
    // owner, so the rules have to tell it apart from a collaborator writing
    // themselves in as owner — which they could do freely before, since the
    // update rule admits collaborators and never looked at which fields changed.
    it('the owner can hand the project to a collaborator', async () => {
        await assertSucceeds(
            projectDoc(Users.Owner, Projects.Public).update({
                owner: Users.Collaborator,
                collaborators: [Users.Owner],
            }),
        );
        // Put it back, so the fixture is what the other tests expect.
        await env.withSecurityRulesDisabled(async (context) => {
            await context
                .firestore()
                .doc(`projects/${Projects.Public}`)
                .update({
                    owner: Users.Owner,
                    collaborators: [Users.Collaborator],
                });
        });
    });

    it('a collaborator cannot make themselves the owner', async () => {
        await assertFails(
            projectDoc(Users.Collaborator, Projects.Unrestricted).update({
                owner: Users.Collaborator,
            }),
        );
    });

    it('a gallery curator cannot take a project in their gallery', async () => {
        await assertFails(
            projectDoc(Users.Curator, Projects.Unrestricted).update({
                owner: Users.Curator,
            }),
        );
    });

    it('a collaborator can still make every other edit', async () => {
        await assertSucceeds(
            projectDoc(Users.Collaborator, Projects.Unrestricted).update({
                timestamp: 2,
            }),
        );
    });
});

describe('updates writes stay owner/collaborator-only', () => {
    // Unique per run: updates are immutable (`allow update: if false`), so a
    // fixed ID left behind in a long-lived emulator would turn this create
    // into a correctly-denied update on the next run.
    const runId = Date.now().toString(36);
    it('owner and collaborator can append updates', async () => {
        await assertSucceeds(
            subDoc(
                Users.Owner,
                Projects.Unrestricted,
                'updates',
                `u-owner-${runId}`,
            ).set({ writer: 'w2', update: 'BBBB' }),
        );
        await assertSucceeds(
            subDoc(
                Users.Collaborator,
                Projects.Unrestricted,
                'updates',
                `u-collab-${runId}`,
            ).set({ writer: 'w3', update: 'CCCC' }),
        );
    });
    it('the last editor out may delete updates, whether owner or collaborator', async () => {
        // Whoever closes a project last deletes the updates its saved copy
        // replaced. Owner-only, a collaborator's clean-up was refused and the
        // log was read whole by everyone who opened the project afterwards.
        for (const uid of [Users.Owner, Users.Collaborator]) {
            const id = `u-delete-${uid}-${runId}`;
            await assertSucceeds(
                subDoc(uid, Projects.Unrestricted, 'updates', id).set({
                    writer: 'w5',
                    update: 'EEEE',
                }),
            );
            await assertSucceeds(
                subDoc(uid, Projects.Unrestricted, 'updates', id).delete(),
            );
        }
    });
    it('curator, commenter, and viewer cannot delete updates', async () => {
        const id = `u-kept-${runId}`;
        await assertSucceeds(
            subDoc(Users.Owner, Projects.Unrestricted, 'updates', id).set({
                writer: 'w6',
                update: 'FFFF',
            }),
        );
        for (const uid of [Users.Curator, Users.Commenter, Users.Viewer])
            await assertFails(
                subDoc(uid, Projects.Unrestricted, 'updates', id).delete(),
            );
    });
    it('curator, commenter, and viewer cannot append updates', async () => {
        for (const uid of [Users.Curator, Users.Commenter, Users.Viewer])
            await assertFails(
                subDoc(uid, Projects.Unrestricted, 'updates', `u-${uid}`).set({
                    writer: 'w4',
                    update: 'DDDD',
                }),
            );
    });
});

describe('a curator reads a project in their gallery and does not edit it', () => {
    // A teacher curates a class's gallery. Able to write its projects, their
    // device rewrote documents it had only opened, over students' newer work.
    it('cannot change its code, name, visibility or anything else', async () => {
        for (const change of [
            { sources: [] },
            { name: 'renamed' },
            { public: true },
            { timestamp: 1 },
            { restrictedGallery: true },
        ])
            await assertFails(
                projectDoc(Users.Curator, Projects.Unrestricted).update(change),
            );
    });

    // Students decide who works on their project; a teacher cannot add
    // anyone to it, themselves included.
    it('cannot add anyone as a collaborator, commenter or viewer', async () => {
        for (const uid of [Users.Curator, Users.Stranger])
            for (const role of ['collaborators', 'commenters', 'viewers'])
                await assertFails(
                    projectDoc(Users.Curator, Projects.Unrestricted).update({
                        [role]: [uid],
                    }),
                );
    });

    it('cannot move it to another gallery, or remove it while changing more', async () => {
        await assertFails(
            projectDoc(Users.Curator, Projects.Unrestricted).update({
                gallery: Galleries.Restricted,
            }),
        );
        await assertFails(
            projectDoc(Users.Curator, Projects.Unrestricted).update({
                gallery: null,
                public: true,
            }),
        );
    });

    it('can take it out of the gallery, and a curator of another cannot', async () => {
        await assertFails(
            projectDoc(Users.OtherCurator, Projects.Unrestricted).update({
                gallery: null,
            }),
        );
        await assertSucceeds(
            projectDoc(Users.Curator, Projects.Unrestricted).update({
                gallery: null,
                stamps: { lamport: 1, fields: {} },
                timestamp: 2,
            }),
        );
        // Out of the gallery, it is no longer theirs to touch at all.
        await assertFails(
            projectDoc(Users.Curator, Projects.Unrestricted).update({
                timestamp: 3,
            }),
        );
        await env.withSecurityRulesDisabled((context) =>
            context
                .firestore()
                .doc(`projects/${Projects.Unrestricted}`)
                .update({ gallery: Galleries.Unrestricted }),
        );
    });
});

describe('presence writes: editors only, and only as themselves', () => {
    it('a curator cannot appear present in a project they only read', async () => {
        for (const project of [Projects.Unrestricted, Projects.Restricted])
            await assertFails(
                subDoc(
                    Users.Curator,
                    project,
                    'presence',
                    'curator-client',
                ).set({ userID: Users.Curator, lastSeen: 1 }),
            );
    });
    it('curator cannot write presence claiming another userID', async () => {
        await assertFails(
            subDoc(
                Users.Curator,
                Projects.Unrestricted,
                'presence',
                'curator-client2',
            ).set({ userID: Users.Owner, lastSeen: 1 }),
        );
    });
    it('curator cannot write presence in a gallery they do not curate', async () => {
        await assertFails(
            subDoc(
                Users.Curator,
                Projects.OtherGallery,
                'presence',
                'curator-client',
            ).set({ userID: Users.Curator, lastSeen: 1 }),
        );
    });
    it('owner and collaborator can write their own presence (regression)', async () => {
        for (const uid of [Users.Owner, Users.Collaborator])
            await assertSucceeds(
                subDoc(
                    uid,
                    Projects.Unrestricted,
                    'presence',
                    `${uid}-client`,
                ).set({ userID: uid, lastSeen: 2 }),
            );
    });
    it('commenter, viewer, classmate, and stranger cannot write presence', async () => {
        for (const uid of [
            Users.Commenter,
            Users.Viewer,
            Users.Classmate,
            Users.Stranger,
        ])
            await assertFails(
                subDoc(
                    uid,
                    Projects.Unrestricted,
                    'presence',
                    `${uid}-client`,
                ).set({ userID: uid, lastSeen: 2 }),
            );
    });
    it('signed-out cannot write presence even on a public project', async () => {
        await assertFails(
            subDoc(null, Projects.Public, 'presence', 'anon-client').set({
                userID: 'anon',
                lastSeen: 3,
            }),
        );
    });
    it('a user can delete their own presence doc; owner can delete any (regression)', async () => {
        await assertSucceeds(
            subDoc(
                Users.Collaborator,
                Projects.Unrestricted,
                'presence',
                `${Users.Collaborator}-client`,
            ).delete(),
        );
        await assertSucceeds(
            subDoc(
                Users.Owner,
                Projects.Unrestricted,
                'presence',
                'curator-client',
            ).delete(),
        );
    });
});

/**
 * Characters in galleries (#822). A gallery is the middle ground a character
 * never had: not public to everyone, not limited to named collaborators, but
 * visible to a class. These pin that the gallery grants read and nothing more —
 * in particular that it grants no write, because a character is remixed rather
 * than edited by the people it's shared with.
 */
describe('character read', () => {
    it('a public character is readable by everyone, including signed-out', async () => {
        for (const uid of [...Object.values(Users), null])
            await assertSucceeds(characterDoc(uid, Characters.Public).get());
    });

    it('a private character is readable only by its owner, collaborators, and moderators', async () => {
        for (const uid of [Users.Owner, Users.Collaborator, Users.Mod])
            await assertSucceeds(characterDoc(uid, Characters.Private).get());
        for (const uid of [
            Users.Curator,
            Users.Classmate,
            Users.Stranger,
            null,
        ])
            await assertFails(characterDoc(uid, Characters.Private).get());
    });

    it('a character in a gallery is readable by that gallery’s curators and creators', async () => {
        for (const uid of [
            Users.Owner,
            Users.Curator,
            Users.Classmate,
            Users.Mod,
        ])
            await assertSucceeds(characterDoc(uid, Characters.InGallery).get());
    });

    it('a character in a private gallery stays hidden from everyone else', async () => {
        for (const uid of [Users.Stranger, Users.OtherCurator, null])
            await assertFails(characterDoc(uid, Characters.InGallery).get());
    });

    it('a character in a public gallery is readable by anyone, including signed-out', async () => {
        for (const uid of [Users.Stranger, Users.OtherCurator, null])
            await assertSucceeds(
                characterDoc(uid, Characters.InPublicGallery).get(),
            );
    });

    it('a character stored before #822 still reads correctly', async () => {
        // No `gallery` key at all. An unguarded field access would be a CEL
        // evaluation error, which fails closed — so the owner's read passing
        // is what proves the guard, not the stranger's failing.
        await assertSucceeds(
            characterDoc(Users.Owner, Characters.Legacy).get(),
        );
        await assertFails(
            characterDoc(Users.Stranger, Characters.Legacy).get(),
        );
    });
});

describe('character write', () => {
    it('the owner and collaborators may update', async () => {
        for (const uid of [Users.Owner, Users.Collaborator])
            await assertSucceeds(
                characterDoc(uid, Characters.Private).update({ updated: 1 }),
            );
    });

    it('a gallery curator may not edit a character shared in their gallery', async () => {
        // Sharing a drawing is not handing it over. A curator's remedy is to
        // remove it from the gallery, which is a write to the gallery doc.
        await assertFails(
            characterDoc(Users.Curator, Characters.InGallery).update({
                updated: 1,
            }),
        );
        await assertFails(
            characterDoc(Users.Classmate, Characters.InGallery).update({
                updated: 1,
            }),
        );
    });

    it('a signed-out visitor may not update or delete', async () => {
        await assertFails(
            characterDoc(null, Characters.Public).update({ updated: 1 }),
        );
        await assertFails(characterDoc(null, Characters.Public).delete());
    });

    it('only the owner may delete', async () => {
        for (const uid of [Users.Collaborator, Users.Curator, Users.Stranger])
            await assertFails(characterDoc(uid, Characters.Private).delete());
    });
});

/**
 * The superuser claim (#TBD).
 *
 * `admin` implies `mod`, so these mirror the moderator cases above with a
 * caller who holds no `mod` claim at all. The last case is the one that is not
 * a mirror: `banned` is not a privilege but the loss of public sharing, so
 * nothing implies it away.
 */
describe('an administrator', () => {
    it('may read a private project they have nothing to do with', async () => {
        await assertSucceeds(
            projectDoc(Users.Admin, Projects.OtherGallery).get(),
        );
    });

    it('may read a private character they have nothing to do with', async () => {
        await assertSucceeds(
            characterDoc(Users.Admin, Characters.Private).get(),
        );
    });

    it('may update a project they have nothing to do with', async () => {
        await assertSucceeds(
            projectDoc(Users.Admin, Projects.OtherGallery).update({
                updated: 1,
            }),
        );
    });

    it('still may not publish while banned', async () => {
        // The whole reason `admin` stops short of `banned`: authority over
        // other people is not immunity from a decision about your own content.
        await assertFails(
            as(Users.BannedAdmin).collection('projects').add({
                id: 'rulestest-banned-admin-project',
                owner: Users.BannedAdmin,
                collaborators: [],
                commenters: [],
                viewers: [],
                gallery: null,
                public: true,
            }),
        );
    });
});

describe('a project arrives as its creator’s own', () => {
    const fresh = (owner: string) => ({
        owner,
        collaborators: [],
        commenters: [],
        viewers: [],
        public: false,
        gallery: null,
        researchConsent: false,
        flags: {
            dehumanization: null,
            violence: null,
            disclosure: null,
            misinformation: null,
        },
    });
    const create = (uid: string, id: string, data: object) =>
        projectDoc(uid, `rulestest-created-${id}`).set(data);

    it('its creator can make one, in no gallery or in one they belong to', async () => {
        await assertSucceeds(
            create(Users.Stranger, 'own', fresh(Users.Stranger)),
        );
        await assertSucceeds(
            create(Users.Classmate, 'own-gallery', {
                ...fresh(Users.Classmate),
                gallery: Galleries.Unrestricted,
            }),
        );
    });

    it('nobody can make one in someone else’s name', async () => {
        await assertFails(create(Users.Stranger, 'forged', fresh(Users.Owner)));
    });

    it('nor put one in a gallery they do not belong to', async () => {
        await assertFails(
            create(Users.Stranger, 'injected', {
                ...fresh(Users.Stranger),
                gallery: Galleries.Unrestricted,
            }),
        );
    });

    it('nor move one of their own into such a gallery later', async () => {
        await assertSucceeds(
            create(Users.Stranger, 'moved', fresh(Users.Stranger)),
        );
        await assertFails(
            projectDoc(Users.Stranger, 'rulestest-created-moved').update({
                gallery: Galleries.Unrestricted,
            }),
        );
    });

    it('someone since removed from a gallery can still save what they left in it', async () => {
        // The Other gallery lists no creators, and Stranger owns a project in it.
        await assertSucceeds(
            projectDoc(Users.Stranger, Projects.OtherGallery).update({
                updated: 2,
            }),
        );
        await assertSucceeds(
            projectDoc(Users.Stranger, Projects.OtherGallery).update({
                gallery: null,
            }),
        );
    });

    it('nor can one arrive already cleared by a moderator', async () => {
        await assertFails(
            create(Users.Stranger, 'cleared', {
                ...fresh(Users.Stranger),
                flags: { ...fresh(Users.Stranger).flags, violence: false },
            }),
        );
    });
});

describe('a character arrives as its creator’s own', () => {
    const fresh = (owner: string, isPublic = false) => ({
        owner,
        collaborators: [],
        public: isPublic,
        gallery: null,
    });

    it('its creator can make one', async () => {
        await assertSucceeds(
            characterDoc(Users.Stranger, 'rulestest-created-character').set(
                fresh(Users.Stranger),
            ),
        );
    });

    it('nobody can make one in someone else’s name', async () => {
        await assertFails(
            characterDoc(Users.Stranger, 'rulestest-forged-character').set(
                fresh(Users.Owner),
            ),
        );
    });

    it('a creator who has lost public sharing cannot make a public one', async () => {
        await assertFails(
            as(Users.BannedAdmin)
                .doc('characters/rulestest-banned-character')
                .set(fresh(Users.BannedAdmin, true)),
        );
        await assertSucceeds(
            as(Users.BannedAdmin)
                .doc('characters/rulestest-banned-character')
                .set(fresh(Users.BannedAdmin, false)),
        );
    });
});

describe('feedback is its author’s, and a vote is one vote', () => {
    const Feedback = 'rulestest-feedback';
    const feedback = (creator: string) => ({ creator, votes: 1, title: 't' });

    it('is created as oneself, with one vote', async () => {
        await assertFails(
            as(Users.Stranger)
                .doc(`feedback/${Feedback}-forged`)
                .set(feedback(Users.Owner)),
        );
        await assertFails(
            as(Users.Stranger)
                .doc(`feedback/${Feedback}-stuffed`)
                .set({ ...feedback(Users.Stranger), votes: 1000 }),
        );
        await assertSucceeds(
            as(Users.Owner)
                .doc(`feedback/${Feedback}`)
                .set(feedback(Users.Owner)),
        );
    });

    it('anyone signed in can add a vote, and only one', async () => {
        const theirs = as(Users.Stranger).doc(`feedback/${Feedback}`);
        await assertSucceeds(theirs.update({ votes: 2 }));
        await assertFails(theirs.update({ votes: 1000 }));
        await assertFails(theirs.update({ votes: 0 }));
        await assertFails(theirs.delete());
    });
});
