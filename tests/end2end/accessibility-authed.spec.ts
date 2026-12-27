import { expect, test, type Page } from '../../playwright/pageErrors';
import {
    expectNoAxeViolationsInBothSchemes,
    expectNoHorizontalOverflow,
    REFLOW_VIEWPORT,
} from '../helpers/checkAccessibility';
import { enUS, text } from '../helpers/localize';
import { createTestCharacter } from '../helpers/createCharacter';
import { createTestGallery } from '../helpers/createGallery';
import { waitForDocumentUpdate } from '../helpers/firestore';
import { loginNewContext } from '../helpers/loginNewContext';
import { uniqueCharacterName } from '../helpers/uniqueCharacterName';
import { optionsOf } from '../helpers/optionsOf';

/**
 * The axe gate for authenticated and content-heavy views: the projects list,
 * an open project editor with its output stage, the character editor, and a
 * tutorial lesson, in both color schemes. Uses the seeded `creator` account
 * so the scanned content is deterministic. Stage output is deliberately IN
 * scope — see accessibility.spec.ts for the policy.
 *
 * Each surface is set up ONCE and scanned in both schemes, via
 * `expectNoAxeViolationsInBothSchemes`. That halves the browser contexts as well
 * as the navigations: every one of these signs in, and restoring Firebase Auth's
 * IndexedDB into a fresh context is not cheap. Measured on the project editor
 * with a running stage, a page flipped mid-test gives axe results identical to a
 * fresh navigation already in that scheme — see the helper.
 */

const LOAD_TIMEOUT = 30_000;

/** A 4x4 PNG of four colors, written out rather than read from disk so the
 *  fixture can't drift away from the test that uses it. */
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAJ0lEQVR4nAXBMQEAAACCMIIZ' +
        'zJNQBnQDDBaHEBMbF6Gmtq7CzOzcPKdjE0EdpVEhAAAAAElFTkSuQmCC',
    'base64',
);

/** Check reflow at the phone width, then put the viewport back, so a later
 *  part of a merged test scans at the configured width as it always did. */
async function expectReflowsThenRestore(page: Page) {
    const viewport = page.viewportSize();
    await page.setViewportSize(REFLOW_VIEWPORT);
    await expectNoHorizontalOverflow(page);
    if (viewport !== null) await page.setViewportSize(viewport);
}

test.describe('authed views', () => {
    test(`the privileges page has no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        // Two surfaces in one page load, because a Playwright test costs
        // seconds and an assertion costs nothing. The home page first: the two
        // privileged links are the only thing in the superuser change that a
        // browser can actually prove, since they are conditionals driven by a
        // token read and have to survive hydration on a prerendered page. Then
        // the table itself, whose row of checkboxes per person is the shape
        // `rowHeader` exists for — without a row header a screen reader reads
        // four boxes named only "Superuser", "Moderator", "Teacher".
        const { context, page } = await loginNewContext(
            browser,
            'admin',
            'password',
        );
        try {
            await page.goto('/en-US');
            await expect(
                page.getByRole('link', { name: /Privileges/i }),
            ).toBeVisible({ timeout: LOAD_TIMEOUT });
            await expect(
                page.getByRole('link', { name: /Moderate/i }),
            ).toBeVisible({ timeout: LOAD_TIMEOUT });

            await page.goto('/en-US/admin');
            // The roster arrives from a callable that pages all of Auth, so
            // wait for a person rather than for the heading the shell renders.
            await expect(page.locator('th[scope="row"]').first()).toBeVisible({
                timeout: LOAD_TIMEOUT,
            });
            await expectNoAxeViolationsInBothSchemes(page);
            await page.setViewportSize(REFLOW_VIEWPORT);
            await expectNoHorizontalOverflow(page);
        } finally {
            await context.close();
        }
    });

    test(`a teacher is kept out of privileges, and the new class form has no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        // Both parts sign in as `teacher`, so they share one sign-in.
        const { context, page } = await loginNewContext(
            browser,
            'teacher',
            'password',
        );
        try {
            await test.step('someone without the claim is told so, and not linked to it', async () => {
                // The gate, from the other side. `teacher` holds a claim but not this
                // one, which is the case that would break if `admin` were ever treated
                // as merely another privilege rather than the one that implies others.
                await page.goto('/en-US');
                await expect(page.getByRole('heading').first()).toBeVisible({
                    timeout: LOAD_TIMEOUT,
                });
                await expect(
                    page.getByRole('link', { name: /Privileges/i }),
                ).toHaveCount(0);

                await page.goto('/en-US/admin');
                await expect(page.getByText(/superuser space/i)).toBeVisible({
                    timeout: LOAD_TIMEOUT,
                });
                // No roster, and nothing to press: the client gate is cosmetic —
                // the callable refuses them too — but it must not show a table it
                // cannot fill.
                await expect(page.locator('.people-table')).toHaveCount(0);
            });

            await test.step('the new class form has no WCAG 2.2 AA violations', async () => {
                // A form full of controls that had never been scanned, and #1347 puts a
                // radiogroup and a checkbox on it. Both branches in one page load: the
                // question with nothing answered, then the email branch, which is where
                // the new controls and the revealed affirmation are.
                await page.goto('/en-US/teach/class/new');
                await expect(page.locator('#class-name')).toBeVisible({
                    timeout: LOAD_TIMEOUT,
                });
                await expectNoAxeViolationsInBothSchemes(page);

                // Choosing email reveals the affirmation, whose visible label is a
                // sibling `<label for>` — Checkbox renders its own only as a
                // tooltip, so the association is the thing worth scanning.
                await page
                    .getByRole('radio', { name: /emailed link/i })
                    .click({ timeout: LOAD_TIMEOUT });
                await expect(page.locator('#email-affirmation')).toBeVisible();
                await expectNoAxeViolationsInBothSchemes(page);
                await page.setViewportSize(REFLOW_VIEWPORT);
                await expectNoHorizontalOverflow(page);
            });
        } finally {
            await context.close();
        }
    });

    test(`the profile page and the projects list, with and without a folder, have no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        // Three surfaces on one `creator` sign-in, ordered so the one that
        // adds a folder runs last and cannot change what the others scan.
        const { context, page } = await loginNewContext(
            browser,
            'creator',
            'password',
        );
        try {
            await test.step('the profile page has no WCAG 2.2 AA violations', async () => {
                // The profile is a row of cards, each of which grew its own heading —
                // so `heading-order` is the rule this scan is really here for. It was
                // in neither axe suite before, which is how seven cards came to have
                // no headings at all.
                await page.goto('/en-US/profile');
                await expect(page.getByTestId('username')).toBeVisible({
                    timeout: LOAD_TIMEOUT,
                });
                // The archive card is the newest of them (#152), and the one whose
                // control only appears when the page is not a read-only session —
                // so assert it is here rather than trusting the scan to notice a
                // card that rendered nothing at all.
                await expect(page.getByTestId('export-account')).toBeVisible();
                await expectNoAxeViolationsInBothSchemes(page);
                await expectReflowsThenRestore(page);
            });

            await test.step('projects list has no WCAG 2.2 AA violations', async () => {
                await page.goto('/en-US/projects');
                // The heavy seeded account's projects render, and the pinned
                // save-status button — which replaced the connection banner —
                // must never hide while they do.
                await expect(page.getByTestId('preview').first()).toBeVisible({
                    timeout: LOAD_TIMEOUT,
                });
                await expect(page.getByTestId('save-status')).toBeVisible();
                // The import control (#152) is the keyboard path to a drop target,
                // so it has to be here and it has to be a real, labelled control —
                // the drop itself can never be scanned.
                await expect(page.getByTestId('import-project')).toBeVisible();
                await expectNoAxeViolationsInBothSchemes(page);
                await expectReflowsThenRestore(page);
            });

            await test.step('projects list with a folder has no WCAG 2.2 AA violations', async () => {
                // Folders add a disclosure, an inline rename field, tiles that can
                // be chosen and dragged, and an instructions region — none of which
                // the plain list scan above covers. A project is left chosen, since
                // the focusable tile and its aria-current are the parts most likely
                // to be wrong.
                //
                // Re-runnable against an emulator that already has a folder
                // from an earlier run, so count before rather than assuming one.
                const folders = page.locator('section.folder');
                const before = await folders.count();
                await page.locator('[data-uiid="new-folder"]').click();
                await expect(folders).toHaveCount(before + 1);
                const tile = page
                    .locator('[data-folder="none"] .project')
                    .first();
                await tile.click({ position: { x: 4, y: 4 } });
                await expect(tile).toHaveAttribute('aria-current', 'true');
                await expectNoAxeViolationsInBothSchemes(page);
                await page.setViewportSize(REFLOW_VIEWPORT);
                await expectNoHorizontalOverflow(page);
            });
        } finally {
            await context.close();
        }
    });

    test(`the project editor, its languages and add-source dialogs, and its chat have no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        // Four surfaces of the same seeded project on one sign-in. The dialogs
        // are closed again before the chat, so each part scans what it did
        // when it was a test of its own.
        // Each part is a full axe scan in both schemes, ~60s together on CI,
        // so the four share a budget sized for four tests rather than one.
        test.setTimeout(120_000);
        const { context, page } = await loginNewContext(
            browser,
            'creator',
            'password',
        );
        try {
            await test.step('project editor has no WCAG 2.2 AA violations', async () => {
                await page.goto('/en-US/project/seed-collab-project');
                // For a fresh login (empty local cache) the name only resolves
                // once cloud sync has, so it doubles as the connection-healthy
                // signal the old banner used to give.
                await expect(page.locator('#project-name')).toHaveValue(
                    'Shared Sketch',
                    { timeout: LOAD_TIMEOUT },
                );
                // Connection and save feedback live on the save-status button,
                // which is pinned in the footer toolbar and must never be
                // hidden in the overflow menu.
                await expect(page.getByTestId('save-status')).toBeVisible();
                await expect(page.getByTestId('editor').first()).toBeVisible();
                // Let the evaluator reach its (reduced-motion) steady state
                // before sampling colors: the seeded program's phrase on stage.
                await expect(page.locator('.output.phrase').first()).toHaveText(
                    'Type here together!',
                );
                await expectNoAxeViolationsInBothSchemes(page, {
                    verbose: true,
                });
            });

            await test.step('languages dialog has no WCAG 2.2 AA violations', async () => {
                // The translate tab carries a progress bar and a budget meter, both
                // of which need an accessible name and AA-contrast text in both
                // schemes, and neither is reachable from the editor scan above.
                await page
                    .locator('[data-uiid="languagesButton"] button')
                    .first()
                    .click();
                await page.getByRole('tab').nth(1).click();
                await expect(
                    page.locator('#languages-tabs-panel'),
                ).toBeVisible();
                await expectNoAxeViolationsInBothSchemes(page);
                await page.keyboard.press('Escape');
                await expect(page.locator('dialog[open]')).toHaveCount(0);
            });

            await test.step('add-source dialog has no WCAG 2.2 AA violations', async () => {
                // The one place that turns data into a source file (#559, #560). Four
                // tabs, and the picture one carries a crop box in a role="application"
                // region plus a slider and a canvas preview — none of it reachable from
                // the editor scan above, and none of it a shape any other dialog has.
                // The camera tab is deliberately not opened: a headless browser has no
                // camera, so what it would scan is the refusal rather than the control.
                await page.locator('[data-uiid="addSource"]').click();
                const dialog = page.getByRole('dialog');
                await expect(dialog).toBeVisible();
                await expectNoAxeViolationsInBothSchemes(page);
                // The picture tab, with a picture chosen, so the crop box and the
                // preview are what is scanned rather than an empty panel.
                await dialog.getByRole('tab').nth(1).click();
                await dialog.locator('input[type="file"]').setInputFiles({
                    name: 'swatch.png',
                    mimeType: 'image/png',
                    buffer: PNG,
                });
                await expect(dialog.locator('canvas').first()).toBeVisible();
                await expectNoAxeViolationsInBothSchemes(page);
                await page.keyboard.press('Escape');
                await expect(page.locator('dialog[open]')).toHaveCount(0);
            });

            await test.step('chat, with its translation controls, has no WCAG 2.2 AA violations', async () => {
                // The editor scan above never opens this tile, so nothing was
                // scanning the chat at all — and it carries two labelled language
                // pickers, a table of people with a picker per row, and the row
                // that replaces the table while a message is being written, which
                // is exactly the shape axe catches mislabelled or duplicated.
                await page.getByTestId('collaborate-toggle').click();
                // The table of people is the tile's other half, and an empty
                // one would pass every check below without being scanned.
                await expect(
                    page.locator('[data-uiid="collaborators"] table'),
                ).toBeVisible();
                // Scoped to the chat, not because anything here is out of
                // scope, but because expanding this tile also reveals the tile
                // footer's overflow toggles — whose labels fail contrast in
                // dark mode (black on --color-pressed, 1.84:1). That is a
                // pre-existing bug in shared chrome, reachable on main by the
                // identical click in chat.spec.ts and simply never scanned
                // before; fixing it means reasoning about every Toggle state,
                // which is not this feature's to decide.
                await expectNoAxeViolationsInBothSchemes(page, {
                    include: ['[data-uiid="collaborate"]'],
                    verbose: true,
                });

                // Writing a message swaps the table of people for a row of
                // whoever can read what you write, which is UI the scan above
                // never sees.
                await page.locator('#new-message').click();
                await expect(
                    page.locator('[data-uiid="collaborators"] .audience'),
                ).toBeVisible();
                await expectNoAxeViolationsInBothSchemes(page, {
                    include: ['[data-uiid="collaborate"]'],
                    verbose: true,
                });

                // The reaction picker is a floating panel outside the tile, so
                // it needs its own pass — scoped to the whole page, since the
                // tile selector above would exclude the very thing being
                // checked.
                const react = page.getByRole('button', { name: 'react' });
                if (await react.count()) {
                    await react.first().click();
                    await expect(
                        page.getByRole('group', {
                            name: 'Choose a reaction',
                        }),
                    ).toBeVisible();
                    await expectNoAxeViolationsInBothSchemes(page, {
                        include: ['[data-uiid="collaborate"]', '.choices'],
                        verbose: true,
                    });
                    await page.keyboard.press('Escape');
                }

                // Saying the message is about some code puts a chip in the
                // message row and a prompt in the editor's footer, neither of
                // which the passes above have seen. Scoped to the page rather
                // than the tile, since the prompt is in the editor.
                await page.locator('[role="application"]').first().click();
                await page
                    .getByRole('button', {
                        name: 'talk about the code where my cursor is',
                    })
                    .first()
                    .click();
                await expect(
                    page.getByRole('button', {
                        name: 'stop talking about this code',
                    }),
                ).toBeVisible();
                // The chip is in the tile and the prompt is in the editor's
                // footer, so both are named. Scoped rather than whole-page for
                // the same reason the passes above are: an unscoped scan here
                // still reports the tile toggle's label at 1.84:1 on
                // --color-pressed in dark mode — the same pre-existing Toggle
                // bug named above, measured again here and still not this
                // feature's to decide. The focused tour button that also failed
                // is fixed: a tile header no longer dims what has focus.
                await expectNoAxeViolationsInBothSchemes(page, {
                    include: [
                        '[data-uiid="collaborate"]',
                        '.editor-notifications',
                    ],
                    verbose: true,
                });
            });

            // The editor's reflow check, last because it resizes the viewport
            // and every scan above runs at the configured width.
            await page.setViewportSize(REFLOW_VIEWPORT);
            await expectNoHorizontalOverflow(page);
        } finally {
            await context.close();
        }
    });

    test(`saving a value as a file works and has no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        // One page load doing both jobs, which is what a Playwright test costs.
        // The a11y scan is the cheap half; the download is the expensive half
        // and the one claim that is genuinely about the browser — everything
        // else about the exporter is a millisecond unit test.
        const { context, page } = await loginNewContext(
            browser,
            'creator',
            'password',
        );
        try {
            await page.goto('/en-US/project/seed-data-project');
            await expect(page.locator('#project-name')).toHaveValue(
                'Pet Survey',
                { timeout: LOAD_TIMEOUT },
            );

            // The button appears only under a value worth a file; this project
            // evaluates to a table, so it should be there.
            const save = page.getByTestId('export-value');
            await expect(save).toBeVisible({ timeout: LOAD_TIMEOUT });
            await save.click();

            await expect(
                page.getByText(text(enUS.ui.export.header)),
            ).toBeVisible();
            await expectNoAxeViolationsInBothSchemes(page);

            // The file actually reaches the browser, with the name and the
            // bytes the dialog promised.
            // Switching format re-serializes and renames the file. Asserted
            // here rather than in its own test because the expensive part of a
            // Playwright test is the page load, and we already have one.
            const dialog = page.getByRole('dialog');
            await dialog.getByRole('radio', { name: 'JSON' }).click();
            await expect(dialog.locator('pre')).toContainText('"legs": 4');
            await expect(
                dialog.getByLabel(text(enUS.ui.export.filename)),
            ).toHaveValue('Pet Survey-Table.json');
            await dialog.getByRole('radio', { name: 'Spreadsheet' }).click();

            const downloading = page.waitForEvent('download');
            // Scoped to the dialog and exact: the button that opened it is
            // named "Save this value as a file", which a substring match on
            // "Save" finds first — and clicking that just reopens the dialog.
            await dialog
                .getByRole('button', {
                    name: text(enUS.ui.export.download),
                    exact: true,
                })
                .click();
            const download = await downloading;
            // The value's own localized name, which en-US capitalizes. WebKit on
            // Linux turns a download name's spaces into underscores; the field
            // above already pins the name the app chose.
            expect(download.suggestedFilename()).toMatch(
                /^Pet[ _]Survey-Table\.csv$/,
            );
        } finally {
            await context.close();
        }
    });

    /**
     * A gallery holding characters (#822). The route scan can't reach this
     * — it needs a seeded gallery id and a character shared into it — and
     * the section is a grid of inert tiles carrying several controls each,
     * which is the shape most likely to lose an accessible name.
     */
    test(`a gallery's characters have no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        const { context, page } = await loginNewContext(
            browser,
            'creator',
            'password',
        );
        try {
            const galleryId = await createTestGallery(page, 'A11y Gallery');
            const characterId = await createTestCharacter(page);
            // Unique per run: a creator's character names have to be
            // unique, and a colliding one is deliberately not saved, which
            // would leave this tile unnamed and the assertion below
            // hunting for a name that was never stored.
            const characterName = uniqueCharacterName('Axe');
            const nameField = page.locator('#character-name');
            await nameField.waitFor({ timeout: LOAD_TIMEOUT });
            await nameField.fill(characterName);
            await nameField.press('Tab');
            // The editor debounces its save, so wait for the name to
            // actually land — otherwise the tile renders as unnamed and
            // the assertion below is looking for the wrong thing.
            await waitForDocumentUpdate(
                page,
                'characters',
                characterId,
                (data) =>
                    typeof data?.name === 'string' &&
                    data.name.endsWith(`/${characterName}`),
            );

            await page.goto(
                `/en-US/character/${characterId}?dialog=character-share`,
            );
            await page.getByRole('tab', { name: 'Gallery' }).click();
            await optionsOf(
                page.locator('#character-gallery-chooser'),
                galleryId,
            ).waitFor({ state: 'attached', timeout: LOAD_TIMEOUT });
            await page
                .locator('#character-gallery-chooser')
                .selectOption(galleryId);
            // Leaving before the share is saved can lose it.
            await waitForDocumentUpdate(
                page,
                'characters',
                characterId,
                (data) => data?.gallery === galleryId,
            );

            await page.goto(`/en-US/gallery/${galleryId}`);
            await expect(
                page.getByRole('img', { name: characterName }),
            ).toBeVisible({ timeout: LOAD_TIMEOUT });
            // The breadcrumb row is excluded, not fixed: its links are
            // 18px tall against WCAG 2.2's 24px target size, which is a
            // pre-existing failure of the shared Breadcrumbs component on
            // every page whose header row carries no taller control beside
            // it. This route is simply the first scanned that is shaped
            // that way — the character editor passes with the same
            // component because its controls make the row 24px. Fixing it
            // changes the vertical rhythm of every breadcrumbed page,
            // which is a design decision of its own rather than part of
            // #822. Everything else on the page, including the new
            // character grid, is held to the full standard.
            await expectNoAxeViolationsInBothSchemes(page, {
                exclude: ['.breadcrumbs'],
            });
        } finally {
            await context.close();
        }
    });

    test(`the character editor and its image importer have no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        // Both parts sign in as `creator`, so they share one sign-in.
        const { context, page } = await loginNewContext(
            browser,
            'creator',
            'password',
        );
        try {
            await test.step('character editor has no WCAG 2.2 AA violations', async () => {
                await page.goto('/en-US/characters');
                const first = page.locator('a[href*="/character/"]').first();
                await expect(first).toBeVisible({ timeout: LOAD_TIMEOUT });
                await first.click();
                await page.waitForURL(/\/character\/[^/]+$/);
                await expect(page.getByRole('application').first()).toBeVisible(
                    { timeout: LOAD_TIMEOUT },
                );
                await expectNoAxeViolationsInBothSchemes(page);
                await expectReflowsThenRestore(page);
            });

            await test.step('the character image importer has no WCAG 2.2 AA violations', async () => {
                // The image importer's crop region is a role="application" the
                // creator drives with the keyboard, and it only renders once its
                // mode is chosen.
                await createTestCharacter(page);
                await page
                    .getByRole('radio', { name: 'image', exact: true })
                    .click();
                await expect(
                    page
                        .getByRole('button', { name: /choose an image file/i })
                        .first(),
                ).toBeVisible({ timeout: LOAD_TIMEOUT });
                await expectNoAxeViolationsInBothSchemes(page);
            });
        } finally {
            await context.close();
        }
    });

    test(`a how-to space and an open how-to have no WCAG 2.2 AA violations`, async ({
        browser,
    }) => {
        // Two surfaces on one sign-in, for the reason this file's header gives:
        // restoring Firebase Auth's IndexedDB into a fresh context is the
        // expensive part, and these differ only by a navigation.
        //
        // Neither had ever been scanned (#1354). The seeded workshop gallery is
        // used rather than a fresh one so both are deterministic: `creator`
        // curates it, so the create control, the drafts sidebar and the
        // configuration dialog are all in the tree, and it holds both published
        // how-tos and drafts.
        const { context, page } = await loginNewContext(
            browser,
            'creator',
            'password',
        );
        try {
            await page.goto('/en-US/gallery/seeded-howto-gallery-id/howto');
            // Attached rather than visible: canvas tiles are virtualized to the
            // camera's viewport, so presence is what says the space has loaded.
            await expect(
                page.getByText('Use color to set mood').first(),
            ).toBeAttached({ timeout: LOAD_TIMEOUT });
            // The save-status button, which replaced the connection banner, is
            // pinned in the footer toolbar and must stay visible here too.
            await expect(page.getByTestId('save-status')).toBeVisible();
            await expectNoAxeViolationsInBothSchemes(page, { verbose: true });

            // An open how-to, which is where the editor, the collaborators
            // panel and the whole social pane live. Both parameters are needed
            // and do different things: `id` pans the camera to the how-to, which
            // is what mounts its tile — they are virtualized to the viewport,
            // and Dialog only reacts to the URL while it is mounted — and
            // `dialog` is Dialog's own reopen-from-a-link mechanism.
            // `seed-howto-01` is published and is the one the seed gives a
            // conversation, so the chat is in the tree too.
            await page.goto(
                '/en-US/gallery/seeded-howto-gallery-id/howto?id=seed-howto-01&dialog=howto:seed-howto-01',
            );
            const howTo = page.locator('dialog[open]').first();
            await expect(howTo).toBeVisible({ timeout: LOAD_TIMEOUT });
            // That it is *this* how-to's dialog, and that the social pane is in
            // it: a whole-page scan of a dialog that opened empty, or of some
            // other dialog, would pass while checking nothing this test is for.
            // Buttons here take their accessible name from `tip`, not the
            // visible `label`, which is what the editor's own spec matches on.
            await expect(
                howTo.getByText('Use color to set mood').first(),
            ).toBeVisible();
            await expect(
                howTo
                    .getByRole('button', {
                        name: text(enUS.ui.howto.bookmarks.canBookmark.tip),
                    })
                    .or(
                        howTo.getByRole('button', {
                            name: text(
                                enUS.ui.howto.bookmarks.alreadyBookmarked.tip,
                            ),
                        }),
                    ),
            ).toBeVisible();
            // Its messages arrive by their own listener after the dialog opens,
            // so wait for the seeded one or the scan sees an empty thread.
            await expect(howTo.getByText('Great how-to!').first()).toBeVisible({
                timeout: LOAD_TIMEOUT,
            });
            await expectNoAxeViolationsInBothSchemes(page, { verbose: true });
        } finally {
            await context.close();
        }
    });
});

test.describe('tutorial', () => {
    test(`tutorial lesson has no WCAG 2.2 AA violations`, async ({ page }) => {
        await page.goto('/en-US/learn');
        // Choose the quick tutorial (if the chooser is showing) and wait
        // for the first lesson's dialog turn to render.
        const quick = page.getByRole('button', { name: 'Quick' });
        await expect(quick).toBeVisible({ timeout: LOAD_TIMEOUT });
        await quick.click();
        await expect(page.getByRole('article').first()).toBeVisible({
            timeout: LOAD_TIMEOUT,
        });
        await expectNoAxeViolationsInBothSchemes(page, { verbose: true });
        await page.setViewportSize(REFLOW_VIEWPORT);
        await expectNoHorizontalOverflow(page);
    });
});
