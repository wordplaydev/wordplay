import {
    expect,
    test,
    type Locator,
    type Page,
} from '../../playwright/pageErrors';
import { grantClipboard } from '../helpers/clipboard';
import { createTestProject } from '../helpers/createProject';

/**
 * Changing a song in blocks by pointing at it: its notes, rests, tempo and
 * instrument. One page load, since each change is a step of the same session.
 */

const Song = `¶The song.

Change it.¶
Stage([Music([Track([1 3 5 ø] instrument: Instrument.piano)] tempo: 120beats/min)])`;

// Wide enough that the whole melody is in view, or the editor scrolls to reach
// its first note and the drag below ends somewhere else.
test.use({ viewport: { width: 1600, height: 900 } });

/** The code alone: no layout, menu triggers, or "+" buttons. */
const code = async (locator: Locator) =>
    ((await locator.textContent()) ?? '').replace(
        /[\s\u200b-\u200d\ufeff▾▼+]/g,
        '',
    );

async function center(locator: Locator) {
    const box = await locator.boundingBox();
    if (box === null) throw new Error('no box');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Drag without a modifier, which is how blocks move, to just before another
 *  item. The layout shifts as a drag starts, so aim again once it has. */
async function dragBefore(page: Page, from: Locator, to: Locator) {
    const before = async () => {
        const box = await to.boundingBox();
        if (box === null) throw new Error('no box');
        return { x: box.x - 4, y: box.y + box.height / 2 };
    };
    const start = await center(from);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    const first = await before();
    await page.mouse.move(first.x, first.y, { steps: 15 });
    await expect(async () => {
        const at = await before();
        await page.mouse.move(at.x, at.y, { steps: 3 });
        await expect(page.locator('.insertion-feedback')).toHaveCount(1, {
            timeout: 500,
        });
        expect(await before()).toEqual(at);
    }).toPass();
    await page.mouse.up();
}

test('a song is changed in blocks by pointing at its parts', async ({
    page,
}) => {
    await grantClipboard(page);
    await createTestProject(page);
    const editor = page.getByTestId('editor').first();
    await editor.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.evaluate(
        (source) => navigator.clipboard.writeText(source),
        Song,
    );
    await page.keyboard.press('ControlOrMeta+v');
    await expect(editor.getByText('Track').first()).toBeVisible();
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(editor.locator('.token-view.blocks').first()).toBeVisible();

    const melody = editor
        .locator('.node-view.Evaluate .node-view.ListLiteral', {
            hasNot: page.locator('.ListLiteral'),
        })
        .first();
    const token = (text: string) =>
        melody
            .locator('.token-view', {
                hasText: new RegExp(`^\\s*${text}\\s*$`),
            })
            .first();

    // One click selects the whole note, so typing replaces it.
    await token('3').click();
    await page.keyboard.type('6');
    await expect.poll(() => code(melody)).toBe('[165ø]');

    // The arrows step the selected note, and leave it selected. There is one
    // pair of them: the side notes don't repeat it in blocks.
    await token('6').click();
    const up = page.locator('[data-uiid="stepUp"]');
    await expect(up).toHaveCount(1);
    await expect(page.locator('[data-uiid="incrementLiteral"]')).toHaveCount(0);
    await up.click();
    await up.click();
    await expect.poll(() => code(melody)).toBe('[185ø]');

    // A rest becomes a note the same way.
    await token('ø').click();
    await page.keyboard.type('4');
    await expect.poll(() => code(melody)).toBe('[1854]');

    // Dropping beside a note inserts there; nothing is replaced.
    await dragBefore(page, token('5'), token('1'));
    await expect.poll(() => code(melody)).toBe('[5184]');

    // Backspace removes one note, and never joins two.
    await token('8').click();
    await page.keyboard.press('Backspace');
    await expect.poll(() => code(melody)).toBe('[514]');
    await expect(melody.locator('.node-view.NumberLiteral')).toHaveCount(3);

    // A note is dragged by any part of it, the ▾ beside its numeral included.
    const note = (text: string) =>
        melody.locator('.node-view.NumberLiteral', { hasText: text }).first();
    await dragBefore(page, note('1').locator('.trigger'), token('5'));
    await expect.poll(() => code(melody)).toBe('[154]');

    // That ▾ offers a rest first, which replaces the note.
    await note('4').locator('.trigger').click();
    const rest = page.getByRole('menuitem').first();
    await expect(rest).toContainText('ø');
    await rest.click();
    await expect.poll(() => code(melody)).toBe('[15ø]');

    // A "+" says what it adds.
    await expect(
        melody.locator('.trigger', { hasText: '+' }).last(),
    ).toHaveAttribute('title', /^add \S/);

    // A comment's one "+" opens the editor's own menu, with what can be added
    // to its text and the comment in another language.
    // Each paragraph before the last keeps a "+" of its own.
    const plus = editor.locator('.node-view.Doc .trigger', { hasText: '+' });
    await expect(plus).toHaveCount(2);
    await plus.last().click();
    const additions = page.getByRole('menu').getByRole('menuitem');
    await expect(additions.filter({ hasText: '¶' }).first()).toBeVisible();
    expect(await additions.count()).toBeGreaterThan(1);
    await page.keyboard.press('Escape');

    // The tempo keeps its unit.
    await editor.locator('.token-view', { hasText: /^\s*120\s*$/ }).click();
    await page.keyboard.type('90');
    await expect
        .poll(() => code(editor.locator('.Input', { hasText: 'tempo' }).last()))
        .toContain('90beats/min');

    // An instrument is chosen by name.
    await editor
        .locator('.PropertyReference', { hasText: 'piano' })
        .last()
        .locator('.trigger')
        .last()
        .click();
    await page
        .getByRole('menuitem')
        .filter({ hasText: 'trumpet' })
        .first()
        .click();
    await expect(editor.getByText('trumpet').first()).toBeVisible();
    await expect(editor.getByText('piano')).toHaveCount(0);

    // A ▾ pressed and let go of elsewhere forgets the press: a later drag that
    // crosses it must stay the drag it was.
    const trigger = editor
        .locator('.PropertyReference', { hasText: 'trumpet' })
        .last()
        .locator('.trigger')
        .last();
    const stage = editor.locator('.node-view.Evaluate').first();
    const whole = await code(stage);
    const pressed = await center(trigger);
    const box = await editor.boundingBox();
    if (box === null) throw new Error('no editor');
    await page.mouse.move(pressed.x, pressed.y);
    await page.mouse.down();
    await page.mouse.move(pressed.x, box.y + box.height - 20);
    await page.mouse.up();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect.poll(() => code(stage)).toBe(whole);

    // A note dropped on its own track's instrument never replaces the track
    // that holds it. The layout shifts as a drag starts, so aim until it holds.
    const instrument = editor
        .locator('.PropertyReference', { hasText: 'trumpet' })
        .last();
    const notes = await code(melody);
    const from = await center(token('5'));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    const first = await center(instrument);
    await page.mouse.move(first.x, first.y, { steps: 15 });
    await expect(async () => {
        const at = await center(instrument);
        await page.mouse.move(at.x, at.y, { steps: 3 });
        expect(await center(instrument)).toEqual(at);
    }).toPass();
    await page.mouse.up();
    await expect(editor.getByText('Track').first()).toBeVisible();
    await expect(editor.getByText('Music').first()).toBeVisible();
    // The note is still the one that was picked up, where it was.
    await expect.poll(() => code(melody)).toBe(notes);
    await expect(editor.getByText('trumpet').first()).toBeVisible();
});
