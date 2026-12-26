import { randomUUID } from 'node:crypto';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from '../../playwright/fixtures';
import { expectNoAxeViolationsInBothSchemes } from '../helpers/checkAccessibility';
import { loginNewContext } from '../helpers/loginNewContext';

const AuthEmulator = 'http://127.0.0.1:9099';
const EmulatorProject = 'demo-wordplay';

/**
 * A page signed in to a new account that has a mailbox, the way a teacher's
 * does: joined with an email address, then signed in with the link the join
 * would have mailed. The emulator sends nothing, but it keeps the link's code.
 */
async function joinWithEmail(
    browser: Browser,
    username: string,
    email: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
    const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:5002',
        storageState: { cookies: [], origins: [] },
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto('/en-US/join');
    await page.selectOption('#region-field', 'US');
    await page.getByTestId('join-next').click();
    await page.locator('#birth-year-field').fill('1990');
    await page.selectOption('#birth-month-field', '1');
    await page.locator('#birth-day-field').fill('1');
    await page.getByTestId('join-next').click();
    // The next step's button appears under the pointer and never settles.
    await page.mouse.move(0, 0);
    await page.getByTestId('join-use-email').click();
    await page.getByTestId('username-field').fill(username);
    await page.locator('#join-email-field').fill(email);
    await page.getByTestId('join-button').click();
    await expect(page.getByText(/link is on its way/i)).toBeVisible({
        timeout: 30_000,
    });

    const sent: { oobCodes?: { email: string; oobCode: string }[] } = await (
        await fetch(
            `${AuthEmulator}/emulator/v1/projects/${EmulatorProject}/oobCodes`,
        )
    ).json();
    const code = sent.oobCodes?.findLast((each) => each.email === email);
    if (code === undefined) throw new Error(`No sign-in link for ${email}`);
    // The login page reads the address it sent the link to from here.
    await page.evaluate(
        (address) => window.localStorage.setItem('email', address),
        email,
    );
    await page.goto(
        `/en-US/login?mode=signIn&oobCode=${code.oobCode}&apiKey=fake`,
    );
    await page.waitForURL(/\/profile$/, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
    });
    return { page, close: () => context.close() };
}

/**
 * Someone asks to teach, a superuser approves, and the page they asked from
 * becomes the teacher's page (launch-scale workstream 7).
 *
 * In a browser because the last step is the point: a claim reaches a session
 * only in a new token, and the request's own document is what tells the open
 * page to fetch one. A teacher used to have to reload, or wait an hour.
 */
test('a request to teach needs a mailbox, and is approved while the page is open', async ({
    page: student,
    browser,
}) => {
    test.setTimeout(120_000);

    // A username-only account is a student's. It is told so before it can
    // write anything, and the form it sees cannot be used.
    await student.goto('/en-US/teach');
    await expect(student.getByTestId('teacher-request-ineligible')).toBeVisible(
        { timeout: 30_000 },
    );
    await expect(
        student.locator('#teacher-request-about textarea'),
    ).toBeDisabled();
    await expect(student.getByTestId('teacher-request-button')).toHaveAttribute(
        'aria-disabled',
        'true',
    );
    // The form, which no scan had reached, with its refusal showing.
    await expectNoAxeViolationsInBothSchemes(student);

    const name = `ask${randomUUID().replaceAll('-', '').slice(0, 8)}`;
    const email = `${name}@example.com`;
    const about = `Grade 6 at ${name} school`;
    const asker = await joinWithEmail(browser, name, email);
    const admin = await loginNewContext(browser, 'admin', 'password');
    try {
        const page = asker.page;
        await page.goto('/en-US/teach');
        await expect(
            page.getByTestId('teacher-request-ineligible'),
        ).toHaveCount(0);
        await page.locator('#teacher-request-about textarea').fill(about);
        await page.getByTestId('teacher-request-button').click();
        await expect(page.getByTestId('teacher-request-pending')).toBeVisible({
            timeout: 30_000,
        });

        // The superuser sees who asked and what they wrote, with their address
        // as a link to write to them.
        await admin.page.goto('/en-US/admin');
        const row = admin.page
            .getByTestId('teacher-request')
            .filter({ hasText: about });
        await expect(row).toBeVisible({ timeout: 30_000 });
        // The roster above is read from the index of holders, which is built
        // from every account the first time anyone asks for it.
        const roster = admin.page.locator('.roster');
        await expect(roster).toContainText('moderator');
        await expect(roster).not.toContainText(name);
        await expect(row.getByRole('link', { name: email })).toHaveAttribute(
            'href',
            `mailto:${email}`,
        );
        await expectNoAxeViolationsInBothSchemes(admin.page);
        await row.getByRole('button', { name: 'Approve' }).click();
        await expect(row).toHaveCount(0, { timeout: 30_000 });

        // No reload: the asker's page notices, takes a new token, and shows
        // what a teacher sees.
        await expect(
            page.getByRole('link', { name: 'Create a class' }),
        ).toBeVisible({ timeout: 30_000 });

        // And the approval reached the index, so the roster lists them.
        await admin.page.reload();
        await expect(admin.page.locator('.roster')).toContainText(name, {
            timeout: 30_000,
        });
    } finally {
        await asker.close();
        await admin.context.close();
    }
});
