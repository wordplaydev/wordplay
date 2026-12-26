import { expect, test } from '../../playwright/fixtures';
import { v4 as uuidv4 } from 'uuid';
import { seedCollaborativeProject } from '../helpers/createCollaborativeProject';
import { getTestFirestore } from '../helpers/firestore';
import { loginNewContext, uidForUsername } from '../helpers/loginNewContext';

/**
 * E2E coverage for live coediting (#135). Two specific scenarios:
 *
 *   - **Same storage, two tabs**: a single user editing the same project in
 *     two tabs of the *same* browser context. localStorage is shared, so the
 *     per-device writer ID (Database.getWriterID) is identical across both
 *     tabs. If anything in the CRDT or presence stack keyed off that ID, the
 *     tabs would filter each other's traffic as self-writes — exactly the
 *     bug that motivated the per-session `sessionID` in ProjectsDatabase.
 *     This test exercises that path.
 *
 *   - **Different storage, two users**: two distinct users in two separate
 *     contexts, each with its own localStorage and Firebase Auth session.
 *     This is the canonical Google-Docs scenario: separate humans on
 *     separate devices coediting the same project. Verifies that edits
 *     propagate bidirectionally through `projects/{id}/updates` → the other
 *     side's Y.Doc → the editor's Source rebuild (the Y.Doc → Source bridge
 *     in ProjectsDatabase.activateCRDT).
 *
 * Both tests type a unique-per-run string in tab A and assert it appears in
 * tab B's editor. The unique string is necessary because the emulator may
 * retain prior-run state and `toContainText` would otherwise match leftover
 * content.
 */

/**
 * How long we'll wait for a typed string to round-trip. Edits converge on a
 * peer through *two* independent channels, so this is the worst-case ceiling
 * for the slower one — not the expected latency:
 *
 *   1. Realtime delta (the fast path): editor → applyCRDTDiff (sync) →
 *      YjsFirestoreProvider flush (~200ms debounce) → addDoc + emulator RTT →
 *      peer's `updates` onSnapshot → applyRemoteUpdate → onChange → re-render.
 *      Normally a few hundred ms.
 *   2. Snapshot fold (the backstop): typing schedules `saveSoon` (~1s
 *      debounce); persist() writes the project doc's `crdt` snapshot; the
 *      peer's project-doc onSnapshot runs `foldRemoteCRDT`, which merges the
 *      full Yjs state (commutative + idempotent) and re-materializes the
 *      editor. This heals anything channel 1 dropped, within ~1–2s of the
 *      last keystroke.
 *
 * Because `toContainText` is a web-first assertion it polls and returns the
 * instant the text appears, so a generous ceiling costs nothing on a healthy
 * run — it only buys headroom when a loaded CI box stalls *both* channels.
 * The 8s ceiling was occasionally too tight under Firefox CI load (the box is
 * single-worker and I/O-bound during these runs); 20s gives real margin while
 * still failing in bounded time if propagation is genuinely broken.
 */
const PROPAGATION_TIMEOUT = 20_000;

/** Open a project and wait for its editor to be visible and ready. */
async function openProject(
    page: import('@playwright/test').Page,
    projectId: string,
) {
    await page.goto(`/en-US/project/${projectId}`);
    // The editor's keyboard-input textarea sits inside the source tile.
    // Waiting for the editor element itself (not the textarea, which may
    // be focused-but-empty) is enough to know hydration finished.
    await page.getByTestId('editor').first().waitFor();
}

/** Focus the source editor and type the given text at the current caret. */
async function typeInEditor(
    page: import('@playwright/test').Page,
    text: string,
) {
    // The textarea with class `keyboard-input` receives keystrokes, but the
    // caret span sits on top of it and intercepts pointer events, so a real
    // click() never lands. focus() bypasses pointer routing and triggers the
    // same onfocusin handler the editor uses to mark itself focused.
    await page.locator('textarea.keyboard-input').first().focus();
    await page.keyboard.type(text);
}

/** An update that changes nothing: an empty document's state, as base64. */
const EmptyUpdate = 'AAAAAAAAAQAAAAAAAA==';

function updatesOf(projectId: string) {
    return getTestFirestore()
        .collection('projects')
        .doc(projectId)
        .collection('updates');
}

async function countUpdates(projectId: string): Promise<number> {
    return (await updatesOf(projectId).get()).size;
}

/** The first source's code, as the cloud holds it. */
async function savedCode(projectId: string): Promise<string> {
    const saved = await getTestFirestore()
        .collection('projects')
        .doc(projectId)
        .get();
    const sources: unknown = saved.data()?.sources;
    const first: unknown = Array.isArray(sources) ? sources[0] : undefined;
    return typeof first === 'object' && first !== null && 'code' in first
        ? String(first.code)
        : '';
}

test('same browser context, two tabs, same user — edits propagate both ways', async ({
    page,
    loggedInUsername,
}) => {
    // Each test makes two back-to-back propagation assertions (A→B then B→A),
    // each with a PROPAGATION_TIMEOUT ceiling. On a healthy run both return in
    // well under a second, but the per-test timeout has to be able to absorb
    // two near-ceiling waits plus setup so the widened headroom is actually
    // usable instead of being cut short by the default 30s.
    test.setTimeout(120_000);

    // Two pages inside one context = shared localStorage / IndexedDB / auth.
    // This is the path where the per-session sessionID matters: without it,
    // both tabs would use the same per-device writer for CRDT updates and
    // would filter each other's traffic as own-writes.
    //
    // Using the fixture's `page` and opening a second page from its context
    // guarantees both tabs share the same authenticated state without
    // having to thread storageState through manually (which is awkward
    // under exactOptionalPropertyTypes).
    const context = page.context();
    const ownerUid = await uidForUsername(loggedInUsername);
    const projectId = await seedCollaborativeProject(ownerUid);

    // An update left behind by an earlier session, as every project edited
    // before updates were published only to peers has.
    await updatesOf(projectId).doc('leftover').set({
        bytes: EmptyUpdate,
        writer: 'gone',
        seq: 0,
        sentAt: 0,
    });

    const tabA = page;
    await openProject(tabA, projectId);

    // Alone, an editor's work reaches the cloud by saving the project, and
    // writes nothing to the update log: that log is for someone present.
    const alone = `so${uuidv4().slice(0, 6)}`;
    await typeInEditor(tabA, alone);
    await expect
        .poll(() => savedCode(projectId), { timeout: PROPAGATION_TIMEOUT })
        .toContain(alone);
    expect(await countUpdates(projectId)).toBe(1);

    // The last editor out deletes the log once its save holds everything.
    // Left by a link, since a page load would not run the code that leaves a
    // project.
    await tabA.getByRole('link', { name: 'Projects' }).click();
    await tabA.waitForURL(/\/projects$/);
    await expect
        .poll(() => countUpdates(projectId), { timeout: PROPAGATION_TIMEOUT })
        .toBe(0);

    const tabB = await context.newPage();
    await openProject(tabA, projectId);
    await openProject(tabB, projectId);
    // What was typed alone arrived with the project, not through the log.
    await expect(tabB.getByTestId('editor').first()).toContainText(alone);

    // A → B
    const fromA = `aa${uuidv4().slice(0, 6)}`;
    await typeInEditor(tabA, fromA);
    await expect(tabB.getByTestId('editor').first()).toContainText(fromA, {
        timeout: PROPAGATION_TIMEOUT,
    });

    // B → A (proves the path works both directions, not just initiator → joiner)
    const fromB = `bb${uuidv4().slice(0, 6)}`;
    await typeInEditor(tabB, fromB);
    await expect(tabA.getByTestId('editor').first()).toContainText(fromB, {
        timeout: PROPAGATION_TIMEOUT,
    });

    // With each other present, the two tabs do use the log. Polled, because
    // the save can deliver an edit before the log's own write has landed.
    await expect
        .poll(() => countUpdates(projectId), { timeout: PROPAGATION_TIMEOUT })
        .toBeGreaterThan(0);

    await tabB.close();
});

test('two browser contexts, two users — edits propagate both ways', async ({
    browser,
}) => {
    // Two logins (~7s each on Firefox CI) plus two near-ceiling propagation
    // waits (PROPAGATION_TIMEOUT each, worst case) have to fit inside the
    // per-test budget, so give this one extra room beyond the default 30s —
    // otherwise the widened propagation headroom gets cut short by the test
    // timeout before the slower convergence channel can land.
    test.setTimeout(90_000);

    // Two contexts each with their own storage = the canonical multi-user
    // scenario. Different per-device writer IDs, different Firebase Auth
    // sessions, different presence docs. The CRDT update stream and the
    // Y.Doc → Source bridge in activateCRDT have to do all the work.
    //
    // Usernames are stable per worker (NOT per run) so loginNewContext's
    // storage-state cache hits on retry — Firefox CI's full login flow is
    // ~7s per session, and two of them per attempt was eating most of
    // the 30s test timeout before assertions could run. Per-worker keys
    // still avoid collision with parallel workers; collision across runs
    // is fine because the project ID is fresh per run and the assertions
    // only check that fresh content propagates.
    const workerIndex = test.info().parallelIndex;
    const usernameA = `collabA${workerIndex}`;
    const usernameB = `collabB${workerIndex}`;
    const password = 'password';

    const sessionA = await loginNewContext(browser, usernameA, password);
    const sessionB = await loginNewContext(browser, usernameB, password);

    const projectId = await seedCollaborativeProject(
        sessionA.uid,
        sessionB.uid,
    );

    await openProject(sessionA.page, projectId);
    await openProject(sessionB.page, projectId);

    // A → B
    const fromA = `aa${uuidv4().slice(0, 6)}`;
    await typeInEditor(sessionA.page, fromA);
    await expect(sessionB.page.getByTestId('editor').first()).toContainText(
        fromA,
        { timeout: PROPAGATION_TIMEOUT },
    );

    // B → A
    const fromB = `bb${uuidv4().slice(0, 6)}`;
    await typeInEditor(sessionB.page, fromB);
    await expect(sessionA.page.getByTestId('editor').first()).toContainText(
        fromB,
        { timeout: PROPAGATION_TIMEOUT },
    );

    await sessionA.context.close();
    await sessionB.context.close();
});
