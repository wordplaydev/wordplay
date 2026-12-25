import { v4 as uuidv4 } from 'uuid';
import { expect, test } from '../../playwright/fixtures';
import { getTestFirestore } from '../helpers/firestore';
import { loginNewContext, uidForUsername } from '../helpers/loginNewContext';

/**
 * E2E coverage for gallery curators' live access to student projects
 * (the teacher-scale incident): a teacher who curates a gallery must be able
 * to open a student's project and
 *
 *   - produce NO permission-denied console errors (the `updates` and
 *     `presence` subcollection rules grant read via canReadProject, exactly
 *     like the parent project doc);
 *   - read it without editing it: the editor is read-only, and the teacher
 *     does not appear present, which would take one of its editors' slots;
 *   - see the student's edits as they are saved;
 *   - comment on it, and take it out of the gallery;
 *   - NOT rewrite the student's doc, opened or not: a curator's device holds
 *     no copy of it that is its own to save (before, a teacher's client
 *     enqueued rewrites of every older-schema student project in every
 *     curated gallery, and wrote any project it opened).
 */

/** Console signatures of the incident; none may appear for the curator. */
const ErrorSignatures =
    /Missing or insufficient permissions|PresenceTracker|YjsFirestoreProvider/;

/** Worst-case ceiling for an edit to round-trip between two clients; see the
 *  rationale on the identical constant in collaborative-editing.spec.ts. */
const PROPAGATION_TIMEOUT = 20_000;

/** Seed a gallery curated by `curatorUid` containing one project owned by
 *  `ownerUid`, still at schema v8. Direct admin writes at the current schema
 *  shapes, for the same reason as seedCollaborativeProject: importing
 *  Project/Gallery here drags the app's JSON locale chain into Playwright's
 *  loader. If GallerySchema or ProjectSchema gain fields, update this seed. */
async function seedCuratedStudentProject(
    curatorUid: string,
    ownerUid: string,
): Promise<{ galleryId: string; projectId: string }> {
    const firestore = getTestFirestore();
    const galleryId = uuidv4();
    const projectId = uuidv4();
    await firestore
        .collection('galleries')
        .doc(galleryId)
        .set({
            v: 2,
            id: galleryId,
            path: null,
            name: { 'en-US': 'Curator Live Gallery' },
            description: { 'en-US': 'Seeded by curator-live-access.spec' },
            words: [],
            projects: [projectId],
            curators: [curatorUid],
            creators: [ownerUid],
            public: false,
            howTos: [],
            howToExpandedVisibility: false,
            howToExpandedGalleries: [],
            howToViewers: {},
            howToViewersFlat: [],
            howToGuidingQuestions: [],
            howToReactions: {},
        });
    await firestore
        .collection('projects')
        .doc(projectId)
        .set({
            // v8 on purpose: one version behind, to observe that the curator's
            // client does NOT backfill it (only contributors do).
            v: 8,
            id: projectId,
            name: 'Student project',
            sources: [{ names: 'start', code: 'Phrase("hi")', caret: 0 }],
            locales: ['en-US'],
            owner: ownerUid,
            collaborators: [],
            public: false,
            listed: true,
            archived: false,
            timestamp: Date.now(),
            persisted: true,
            gallery: galleryId,
            flags: {
                dehumanization: null,
                violence: null,
                disclosure: null,
                misinformation: null,
            },
            nonPII: [],
            chat: null,
            history: [],
            restrictedGallery: false,
            viewers: [],
            commenters: [],
            stamps: { lamport: 0, fields: {} },
            crdt: null,
        });
    return { galleryId, projectId };
}

/** Poll the emulator until the project has a presence doc for the given
 *  user (or time out). */
async function waitForPresence(
    projectId: string,
    userId: string,
    timeoutMs = 15_000,
): Promise<boolean> {
    const firestore = getTestFirestore();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const snapshot = await firestore
            .collection('projects')
            .doc(projectId)
            .collection('presence')
            .where('userID', '==', userId)
            .limit(1)
            .get();
        if (!snapshot.empty) return true;
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
}

test('a curator reads a student project live, comments on it and removes it, without editing it', async ({
    page,
    loggedInUsername,
    browser,
}) => {
    // Two full sessions plus a 20s propagation ceiling need headroom beyond
    // the default 30s.
    test.setTimeout(120_000);

    // The worker's signed-in user is the teacher; the student gets their own
    // context (own storage, auth session, and writer ID).
    const teacherUid = await uidForUsername(loggedInUsername);
    // A test-specific student: gallery seeds list the student as a gallery
    // creator, so a student account shared with the other test would stream
    // that test's docs through its own listeners and (correctly, as owner)
    // backfill them — racing that test's assertions.
    const student = await loginNewContext(
        browser,
        'curatorliveStudentLive',
        'password',
    );
    try {
        const { projectId, galleryId } = await seedCuratedStudentProject(
            teacherUid,
            student.uid,
        );

        // Capture the teacher's console from before navigation; the incident
        // signatures must never appear.
        const suspiciousMessages: string[] = [];
        page.on('console', (message) => {
            if (ErrorSignatures.test(message.text()))
                suspiciousMessages.push(message.text());
        });

        // Teacher opens the student's project.
        await page.goto(`/en-US/project/${projectId}`);
        await page.getByTestId('editor').first().waitFor();

        // The project is the student's to change.
        await expect(page.getByTestId('editor').first()).toHaveClass(
            /readonly/,
        );

        // The student edits in their own session; the curator sees it once
        // it is saved.
        const marker = `curatorsees${Date.now().toString(36)}`;
        await student.page.goto(`/en-US/project/${projectId}`);
        await student.page
            .locator('[data-testid="editor"]:not(.readonly)')
            .first()
            .waitFor();
        await student.page.locator('textarea.keyboard-input').first().focus();
        await student.page.keyboard.type(` "${marker}"`);
        await expect(page.getByTestId('editor').first()).toContainText(marker, {
            timeout: PROPAGATION_TIMEOUT,
        });

        // The student's save brought the project's card with it: this
        // project was stored before cards existed, and a list of the gallery
        // reads cards. It says who may see it exactly as the project does.
        const card = () =>
            getTestFirestore().collection('projectcards').doc(projectId).get();
        await expect
            .poll(async () => (await card()).data(), {
                timeout: PROPAGATION_TIMEOUT,
            })
            .toMatchObject({
                id: projectId,
                name: 'Student project',
                owner: student.uid,
                gallery: galleryId,
                public: false,
            });

        // Reading is not being present: the teacher takes no editor's slot.
        expect(await waitForPresence(projectId, teacherUid, 1)).toBe(false);

        // A curator may comment, which is how a teacher gives feedback.
        await page.getByTestId('collaborate-toggle').click();
        const composer = page.locator('#new-message');
        await composer.waitFor();
        await composer.click();
        await page.keyboard.type('Nice work');
        await page
            .locator(
                'button[aria-label^="send a message to your collaborators"]',
            )
            .click();
        await expect
            .poll(
                async () => {
                    const chat = await getTestFirestore()
                        .collection('chats')
                        .doc(projectId)
                        .get();
                    const messages: unknown = chat.data()?.messages;
                    return Array.isArray(messages)
                        ? messages.map((message) => message.creator)
                        : [];
                },
                { timeout: PROPAGATION_TIMEOUT },
            )
            .toContain(teacherUid);

        // A gallery that gains a curator puts them in the conversation about
        // each of its projects, with no session asking: a curator's device
        // holds cards, not projects, so the server derives the list.
        const participants = async () => {
            const list: unknown = (
                await getTestFirestore()
                    .collection('chats')
                    .doc(projectId)
                    .get()
            ).data()?.participants;
            return Array.isArray(list) ? list : [];
        };
        const coTeacher = `co-teacher-${galleryId}`;
        await getTestFirestore()
            .collection('galleries')
            .doc(galleryId)
            .update({ curators: [teacherUid, coTeacher] });
        await expect
            .poll(participants, { timeout: PROPAGATION_TIMEOUT })
            .toContain(coTeacher);

        // And may take the project out of the gallery, changing nothing else
        // about it: the student's marker is still in its code afterwards.
        await page.goto(`/en-US/gallery/${galleryId}`);
        // The gallery lists the project from its card: the teacher's session
        // no longer holds every project in the gallery, only the one opened.
        await expect(
            page.locator(`a[href*="/project/${projectId}"]`).first(),
        ).toBeVisible({ timeout: PROPAGATION_TIMEOUT });
        await page
            .getByRole('button', { name: 'remove project from gallery' })
            .first()
            .click();
        await page.getByText('remove', { exact: true }).click();
        await expect
            .poll(
                async () =>
                    (
                        await getTestFirestore()
                            .collection('projects')
                            .doc(projectId)
                            .get()
                    ).data()?.gallery,
                { timeout: PROPAGATION_TIMEOUT },
            )
            .toBeNull();

        // The card left the gallery in the same write, so no list of the
        // gallery goes on showing it. Nothing else of it is the curator's.
        expect((await card()).data()).toMatchObject({
            gallery: null,
            name: 'Student project',
            owner: student.uid,
        });

        // Out of the gallery, the teacher is no longer in the conversation.
        // No client may write that list, so this is the server deriving it
        // from the project when a session notices the two disagree.
        await expect
            .poll(
                async () => {
                    const participants: unknown = (
                        await getTestFirestore()
                            .collection('chats')
                            .doc(projectId)
                            .get()
                    ).data()?.participants;
                    return Array.isArray(participants) ? participants : [];
                },
                { timeout: PROPAGATION_TIMEOUT },
            )
            .toEqual([student.uid]);
        const after = (
            await getTestFirestore().collection('projects').doc(projectId).get()
        ).data();
        expect(JSON.stringify(after?.sources)).toContain(marker);
        expect(after?.owner).toBe(student.uid);

        // The curator never produced a permissions error, a presence failure,
        // or a Yjs subscription failure. (The curator-only schema test below
        // covers the no-rewrite guarantee.)
        expect(suspiciousMessages).toEqual([]);
    } finally {
        await student.context.close();
    }
});

test('a curator session does not mass-rewrite older-schema student projects it has not opened', async ({
    page,
    loggedInUsername,
    browser,
}) => {
    test.setTimeout(90_000);
    const teacherUid = await uidForUsername(loggedInUsername);
    // The student account only needs to exist to own the docs; they never
    // open them in this test. Test-specific (see the note in the live-access
    // test): a session signed in as this student would own these docs and
    // legitimately backfill them, defeating the assertion.
    const student = await loginNewContext(
        browser,
        'curatorliveStudentSchema',
        'password',
    );
    await student.context.close();

    // Two v8 student projects in the teacher's gallery. The teacher opens
    // only the first; the second reaches their client purely through the
    // curator gallery listener. Before the fix, the listener enqueued a
    // schema-upgrade rewrite of EVERY older-schema doc it streamed — the
    // teacher-scale mass-write storm — and opening one wrote it too, since
    // ProjectView persists an auto preview for whoever may edit. A curator
    // may not, so neither document is touched.
    const opened = await seedCuratedStudentProject(teacherUid, student.uid);
    const unopened = await seedCuratedStudentProject(teacherUid, student.uid);

    await page.goto(`/en-US/project/${opened.projectId}`);
    await page.getByTestId('editor').first().waitFor();
    // Give the open project's listener, the tracked-project sweep, and the
    // save debounce (1s) ample time to have fired if the backfill were
    // (wrongly) enqueued for a curator.
    await page.waitForTimeout(6_000);

    const doc = await getTestFirestore()
        .collection('projects')
        .doc(unopened.projectId)
        .get();
    expect(doc.data()?.v).toBe(8);
    const openedDoc = await getTestFirestore()
        .collection('projects')
        .doc(opened.projectId)
        .get();
    expect(openedDoc.data()?.v).toBe(8);
});
