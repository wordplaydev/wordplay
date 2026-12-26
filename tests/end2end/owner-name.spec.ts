import { expect, test } from '../../playwright/pageErrors';

/**
 * Naming the people in a public gallery, for a visitor who is not signed in,
 * was a function call and an App Check token on every visit. Now it is a read
 * of a document anyone may read, and only the first visit to an account that
 * has no such document asks the server, which leaves one behind.
 */
test('a signed-out visit names a gallery’s people, asking the server only the first time', async ({
    browser,
}) => {
    const gallery = '/en-US/gallery/seed-public-gallery-00';

    // Whoever visits first has the document written, if no test before this
    // one already has: the server is asked, and its answer leaves one.
    const first = await browser.newContext();
    try {
        const page = await first.newPage();
        await page.goto(gallery);
        await expect(
            page.locator('.creator', { hasText: 'creator' }).first(),
        ).toBeVisible({ timeout: 30000 });
    } finally {
        await first.close();
    }

    // The next visitor reads that document. A name on screen with no call to
    // the server can only have come from it.
    const second = await browser.newContext();
    try {
        const page = await second.newPage();
        const asked: string[] = [];
        page.on('request', (request) => {
            if (request.url().includes('getCreators'))
                asked.push(request.url());
        });
        await page.goto(gallery);
        // The header's own chip says "login" to a visitor; this is the curator.
        await expect(
            page.locator('.creator', { hasText: 'creator' }).first(),
        ).toBeVisible({ timeout: 30000 });
        expect(asked).toEqual([]);
    } finally {
        await second.close();
    }
});
