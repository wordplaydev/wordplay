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

test('a playing read-only stage selects nothing, and input reaches the program', async ({
    page,
}) => {
    test.setTimeout(60000);
    // Three selectable targets: one under a non-selectable phrase, one under a
    // non-selectable group (as output following Pointer() sits over whatever it
    // points at), and one that will hold an SVG, as a custom character glyph does.
    await pasteSource(
        page,
        [
            'Stage([',
            "Phrase('a' name: 'a' selectable: ⊤ place: Place(-4m 0m))",
            "Phrase('b' name: 'b' selectable: ⊤ place: Place(0m 0m))",
            "Phrase('c' name: 'c' selectable: ⊤ place: Place(4m 0m))",
            "Phrase('🔪🔪' place: Place(-4m 0m))",
            "Group(Row() [Phrase('🔪🔪')] place: Place(0m 0m))",
            "Phrase('chose \\Choice()\\' name: 'status' place: Place(0m 3m))",
            "Phrase(Button(ø) ? 'down' 'up' name: 'button' place: Place(0m -3m))",
            '])',
        ].join('\n'),
    );
    const output = (name: string) =>
        page.locator(`.output.phrase[data-name="${name}"]`);
    const status = output('status');
    await expect(status).toHaveText('chose');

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
    // Drag across the status rather than a target, so the press can't choose one.
    expect(await dragAcross(page, '.output.phrase[data-name="status"]')).toBe(
        '',
    );
    await expect(status).toHaveText('chose');

    // Clicks by coordinates: the covers take no pointer events, so a locator
    // click would refuse them.
    async function center(name: string) {
        const box = await output(name).boundingBox();
        expect(box).not.toBeNull();
        return [box!.x + box!.width / 2, box!.y + box!.height / 2] as const;
    }

    // A click on a covered target reaches it, through a phrase and through a group.
    for (const name of ['a', 'b']) {
        await page.mouse.click(...(await center(name)));
        await expect(status).toHaveText(`chose ${name}`);
    }

    // A click on an SVG inside a phrase chooses the phrase.
    await output('c').evaluate((phrase) => {
        const svg = document.createElementNS(
            'http://www.w3.org/2000/svg',
            'svg',
        );
        svg.setAttribute('width', '40');
        svg.setAttribute('height', '40');
        phrase.appendChild(svg);
    });
    const svg = await page
        .locator('.output.phrase[data-name="c"] svg')
        .boundingBox();
    expect(svg).not.toBeNull();
    await page.mouse.click(svg!.x + svg!.width / 2, svg!.y + svg!.height / 2);
    await expect(status).toHaveText('chose c');

    // A press on the stage released somewhere else still lets go of Button.
    const button = output('button');
    await page.mouse.move(...(await center('b')));
    await page.mouse.down();
    await expect(button).toHaveText('down');
    // The page footer is outside the output tile, so the stage sees no release.
    const outside = await page.locator('footer').last().boundingBox();
    expect(outside).not.toBeNull();
    await page.mouse.move(outside!.x + 2, outside!.y + 2, { steps: 5 });
    await page.mouse.up();
    await expect(button).toHaveText('up');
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
