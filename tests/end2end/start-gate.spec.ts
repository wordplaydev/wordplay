import { expect, test } from '../../playwright/pageErrors';

/**
 * The content-warning gate has to fit whatever output view it covers. The
 * guide's inline examples are the small end of that range (roughly 240x180),
 * and the gate used to overflow them and clip its own Start button off screen.
 *
 * This concept gates because `analyzeSource`'s RiskyAnimations table maps
 * `shake` to a motion risk on any reference (PhotosensitivityAnalysis.ts), and
 * the shake doc's second paragraph holds nothing but that example, which
 * SegmentHTMLView renders as an evaluated ExampleUI -> OutputPreview ->
 * StartGate. If a doc edit ever un-gates it, this test stops finding the gate;
 * any other Sequence entry in RiskyAnimations (flash, wiggle, pulse) works.
 */
test('the gate fits a small guide preview and its Start button is reachable', async ({
    page,
}) => {
    await page.goto('/en-US/guide/code/outputs/Sequence/shake');

    const gate = page.locator('[data-uiid="start-gate"]').first();
    // Hydration can be slow; matches the accessibility sweep's budget.
    await expect(gate).toBeVisible({ timeout: 15000 });

    const start = page.getByTestId('start-gate-start').first();
    await expect(start).toBeVisible();

    const gateBox = await gate.boundingBox();
    const startBox = await start.boundingBox();
    expect(gateBox).not.toBeNull();
    expect(startBox).not.toBeNull();
    if (gateBox === null || startBox === null) return;

    // The button must lie inside the gate, which is inset: 0 on the clipping
    // box — so containment here means it isn't clipped out of the output view.
    // A pixel of slack absorbs subpixel layout rounding.
    const slack = 1;
    expect(startBox.x).toBeGreaterThanOrEqual(gateBox.x - slack);
    expect(startBox.y).toBeGreaterThanOrEqual(gateBox.y - slack);
    expect(startBox.x + startBox.width).toBeLessThanOrEqual(
        gateBox.x + gateBox.width + slack,
    );
    expect(startBox.y + startBox.height).toBeLessThanOrEqual(
        gateBox.y + gateBox.height + slack,
    );

    // No force: Playwright's actionability check requires the button's center to
    // actually receive pointer events, which is what the clipping broke.
    await start.click();
    await expect(gate).toHaveCount(0);
});

/**
 * A guide example that reads a micro:bit plays without the gate, on the values a
 * board lying untouched would report, so its stage is covered by a card saying so,
 * with a way to connect a board and a way to keep going without one. A browser with
 * no Bluetooth (Safari, Firefox) can't connect one, so it shows no card; removing
 * `navigator.bluetooth` before the page loads stands in for those browsers.
 */
test('a micro:bit example says no board is connected only where Bluetooth exists', async ({
    page,
}) => {
    // Chromium on Linux, where CI runs, has no Web Bluetooth unless a flag enables it, so
    // stand one in that can only be asked and refuse; the card is the same on any platform.
    await page.addInitScript(() => {
        if ('bluetooth' in navigator) return;
        Object.defineProperty(Navigator.prototype, 'bluetooth', {
            configurable: true,
            get: () => ({
                getAvailability: async () => true,
                getDevices: async () => [],
                requestDevice: async () => {
                    throw new DOMException(
                        'No device selected',
                        'NotFoundError',
                    );
                },
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            }),
        });
    });
    await page.goto('/en-US/guide/code/inputs/MicroBitButton');
    const card = page.locator('[data-uiid="start-gate"]').first();
    // Hydration can be slow; matches the accessibility sweep's budget.
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card).toContainText('No micro:bit connected');
    await expect(page.getByTestId('microbit-connect').first()).toBeVisible();

    // Setup opens from the card; nothing past choosing a board can run without one.
    await page.getByTestId('microbit-setup-open').first().click();
    const setup = page.getByTestId('microbit-setup');
    await expect(setup).toBeVisible();
    await expect(page.getByTestId('microbit-setup-choose')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(setup).toHaveCount(0);

    await page.getByTestId('microbit-without').first().click();
    await expect(page.getByTestId('microbit-without')).toHaveCount(0);

    await page.addInitScript(() => {
        Reflect.deleteProperty(Navigator.prototype, 'bluetooth');
    });
    await page.reload();
    // The stage is the card's host, so once it shows, the card would too.
    await expect(page.locator('[data-uiid="stage"]').first()).toBeVisible({
        timeout: 15000,
    });
    await expect(page.getByTestId('microbit-connect')).toHaveCount(0);
});
