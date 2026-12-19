import fs from 'fs';
import path from 'path';
import {
    applyLocalization,
    type LocalizationBundle,
} from '../../functions/src/applyLocalization';
import { must } from '../../src/util/nullable';
import { targetOf, textAt } from '../../functions/src/localeText';
import { expect, test } from '../../playwright/fixtures';
import type LocaleText from '../../src/locale/LocaleText';
import { dialogTextPath } from '../../src/tutorial/TutorialPath';
import { expectNoAxeViolationsInBothSchemes } from '../helpers/checkAccessibility';
import { editPersisted, enUS, text } from '../helpers/localize';

/**
 * A translation someone read and kept has to reach the maintainers as surely as
 * one they changed, and so does anything done to a tutorial, whose text lives in
 * a file of its own. So this follows both from the page they're made on into the
 * request that's sent, and applies that request to the shipped files.
 */

function shipped(file: string) {
    return JSON.parse(
        fs.readFileSync(
            path.resolve('static', 'locales', 'es-MX', file),
            'utf8',
        ),
    );
}

const esMX: LocaleText = shipped('es-MX.json');
const labels = esMX.ui.page.localize;

/** A string in Spanish, or the English shown while it is yet to be written. */
function shown(spanish: string, english: string) {
    return text(spanish.startsWith('$?') ? english : spanish);
}

const approve = shown(
    esMX.ui.localize.button.approve,
    enUS.ui.localize.button.approve,
);

test('approvals and tutorial edits are sent, and land where they belong', async ({
    page,
}) => {
    // Approve one string in the workspace, which moves on to the next.
    await page.goto('/es-MX/localize');
    await page
        .getByRole('tab', { name: text(labels.tabs.labels[1]) })
        .click({ timeout: 20000 });
    await page.locator('#localize-filter').fill('ui.page.about');
    const count = page.locator('.entry-nav .entry-indicator');
    // The filter waits for a pause in typing, and until then counts every string.
    await expect(count).toHaveText(/^— \/ \d{1,2}$/);
    const before = Number((await count.textContent())?.split('/')[1]);
    await page
        .locator('.entry-nav')
        .getByRole('button', { name: text(labels.nextEntry) })
        .click();
    const actions = page.locator('.editor-actions');
    await actions.getByRole('button', { name: approve }).click();
    await expect(count).toHaveText(`1 / ${before - 1}`);

    // Approve one line of the tutorial in place, and edit another.
    const approvedLine = dialogTextPath('quick', 0, 0, 1);
    const editedLine = dialogTextPath('quick', 0, 0, 4);
    await page.goto('/es-MX/learn?act=1&scene=1&pause=1&tutorial=quick');
    await page
        .getByRole('button', { name: text(esMX.ui.localize.toggle.mode.off) })
        .first()
        .click({ timeout: 20000 });
    const dialog = page.locator('.turns .markup-localizing').first();
    const edit = dialog.getByRole('button', {
        name: text(esMX.ui.localize.button.edit),
    });
    await edit.first().click();
    await dialog.getByRole('button', { name: approve }).click();
    await expect(
        dialog.getByRole('img', {
            name: text(esMX.ui.template.machineTranslated),
        }),
    ).toHaveCount(0);

    await page.goto('/es-MX/learn?act=1&scene=1&pause=2&tutorial=quick');
    await edit.first().click({ timeout: 20000 });
    await dialog.locator('textarea').fill('Uno.\n\nDos.');
    await dialog
        .getByRole('button', { name: text(esMX.ui.localize.button.submit) })
        .first()
        .click();
    await editPersisted(page, editedLine);
    // With the mode on, choosing a tab would edit its label.
    await page
        .getByRole('button', { name: text(esMX.ui.localize.toggle.mode.on) })
        .first()
        .click();

    // All three are in the batch.
    await page.goto('/es-MX/localize');
    await page
        .getByRole('tab', { name: text(labels.tabs.labels[4]) })
        .click({ timeout: 20000 });
    await expect(page.locator('.bundle-item')).toContainText(editedLine);
    await expect(page.locator('.approvals li')).toHaveCount(2);
    await expectNoAxeViolationsInBothSchemes(page);

    let sent: { data: LocalizationBundle } | undefined;
    await page.route('**/submitLocalizationBundle', async (route) => {
        sent = route.request().postDataJSON();
        await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                result: {
                    prUrl: 'https://github.com/wordplaydev/wordplay/pull/1',
                    skipped: [],
                },
            }),
        });
    });
    await page
        .getByRole('textbox', {
            name: text(labels.descriptionField.description),
        })
        .fill('Leído.');
    await page.locator('#localize-not-spam').check();
    await page.locator('.submit-actions button').click();
    await expect(page.locator('.approvals')).toHaveCount(0);
    await expect(page.locator('.bundle-item')).toHaveCount(0);

    // What was sent applies to the files as they are, with nothing left out.
    const { data } = must(sent, 'a submission');
    const quick = shipped('es-MX-tutorial-quick.json');
    const result = applyLocalization(
        { locale: shipped('es-MX.json'), 'tutorial-quick': quick },
        {},
        data,
    );
    expect(result.skipped).toEqual([]);
    expect(result.edits.map(({ key }) => key)).toEqual([editedLine]);
    expect(result.reviews.map(({ key }) => key)).toContain(approvedLine);
    expect(result.reviews).toHaveLength(2);
    const target = targetOf(editedLine);
    expect(target && textAt(quick, target)).toBe('Uno.\n\nDos.');
});
