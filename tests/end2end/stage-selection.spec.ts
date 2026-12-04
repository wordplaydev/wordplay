import { expect, test } from '../../playwright/fixtures';
import { grantClipboard } from '../helpers/clipboard';
import { createTestProject } from '../helpers/createProject';

/**
 * Selecting output text.
 *
 * The stage is a drag surface — panning, and moving output while paused — and a
 * drag can't both pan and select, since the browser decides which at mousedown.
 * So text is selectable only where there is no gesture to compete with: on a
 * read-only stage that isn't playing (the whole drag/pan block is gated on
 * `editable`, and while it plays a press is input to the program), and in
 * non-stage value output, which has no gestures at all.
 */

/** Drag across an element and return whatever the browser selected. */
async function dragAcross(
    page: import('@playwright/test').Page,
    selector: string,
) {
    const box = await page.locator(selector).first().boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + 1, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width - 1, box!.y + box!.height / 2, {
        steps: 12,
    });
    await page.mouse.up();
    return page.evaluate(() => window.getSelection()?.toString() ?? '');
}

async function pasteSource(
    page: import('@playwright/test').Page,
    code: string,
) {
    await grantClipboard(page);
    await createTestProject(page);
    const editor = page.getByTestId('editor').first();
    await editor.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.evaluate((c) => navigator.clipboard.writeText(c), code);
    await page.keyboard.press('ControlOrMeta+v');
}

test('an editable stage stays unselectable, so a drag still pans', async ({
    page,
}) => {
    test.setTimeout(60000);
    await pasteSource(page, "Phrase('hello world')");
    await expect(page.locator('.output.phrase')).toHaveText('hello world');

    await expect(page.locator('.stage')).not.toHaveClass(/readonly/);
    expect(await dragAcross(page, '.output.phrase')).toBe('');
});

test('a playing read-only stage selects nothing, and clicks pass through unselectable phrases', async ({
    page,
}) => {
    test.setTimeout(60000);
    // A non-selectable cover sits on top of a selectable target, as a phrase
    // following Pointer() sits over whatever it points at.
    await pasteSource(
        page,
        "Stage([Phrase('target' name: 'target' selectable: ⊤ size: 3m) Phrase(Choice() = 'target' ? 'chosen' 'waiting' place: Place(0m 4m)) Phrase('🔪🔪🔪🔪' size: 3m)])",
    );
    await expect(page.locator('.output.phrase').nth(1)).toHaveText('waiting');

    // Switch modes the way a creator does rather than reloading: a reload races
    // the paste reaching the database, and the reloaded project comes back blank.
    // ProjectModes is ['edit', 'debug', 'play'], so play is the third radio.
    const modes = page.locator(
        '[data-uiid="modeSwitcher"] button[role="radio"]',
    );
    await modes.nth(2).click();
    await expect(modes.nth(2)).toHaveAttribute('aria-checked', 'true');

    // Play mode is not editable, but the stage is playing, so a press is input
    // to the program rather than the start of a selection.
    const stage = page.locator('.stage').first();
    await expect(stage).toHaveClass(/readonly/);
    await expect(stage).toHaveClass(/live/);
    // Drag across the status rather than the target, so the press can't choose it.
    expect(await dragAcross(page, '.output.phrase >> nth=1')).toBe('');
    await expect(page.locator('.output.phrase').nth(1)).toHaveText('waiting');

    // A click on the cover reaches the target beneath it. By coordinates, since
    // the cover takes no pointer events and a locator click would refuse it.
    const cover = await page.locator('.output.phrase').nth(2).boundingBox();
    expect(cover).not.toBeNull();
    await page.mouse.click(
        cover!.x + cover!.width / 2,
        cover!.y + cover!.height / 2,
    );
    await expect(page.locator('.output.phrase').nth(1)).toHaveText('chosen');
});

test('value output that is not a stage is always selectable', async ({
    page,
}) => {
    test.setTimeout(60000);
    await pasteSource(page, '1 + 2');
    // A number is not a stage, so it renders through ValueView instead.
    await expect(page.locator('.message .value').first()).toContainText('3');
    expect(await dragAcross(page, '.message .value')).toContain('3');
});
