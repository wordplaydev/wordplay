import { randomUUID } from 'node:crypto';
import { expect, test } from '../../playwright/pageErrors';
import { expectNoAxeViolationsInBothSchemes } from '../helpers/checkAccessibility';
import { loginNewContext } from '../helpers/loginNewContext';

/**
 * A teacher gives a student a new password (launch-scale workstream 6).
 *
 * In a browser because the claim is the whole path: the class page's control,
 * the callable behind it, and the server's record of who made the account. A
 * teacher can add any account to their class, so the half that matters is the
 * refusal for a student they did not make.
 */
test('a teacher changes the password of a student they made, and of no other', async ({
    browser,
}) => {
    const { context, page } = await loginNewContext(
        browser,
        'teacher',
        'password',
    );
    try {
        await page.goto('/en-US/teach/class/seeded-class-id');

        // Make an account, which is what records this teacher as its maker.
        // Random, since tests running at once share the seeded class.
        const username = `late${randomUUID().replaceAll('-', '').slice(0, 8)}`;
        await page.locator('#new-student-username').fill(username);
        await page.locator('#new-student-password').fill('first password');
        await page.getByTestId('new-student-button').click();
        await expect(page.getByTestId('new-student-created')).toContainText(
            username,
            { timeout: 30_000 },
        );

        // Their own student: the new password is shown once.
        const picker = page.locator('#reset-password-student');
        await picker.selectOption({ label: username });
        await page.locator('#reset-password-password').fill('second password');
        await page.getByTestId('reset-password-button').click();
        const changed = page.getByTestId('reset-password-changed');
        await expect(changed).toContainText(username, { timeout: 30_000 });
        await expect(changed).toContainText('second password');

        // The class page as its teacher sees it had never been scanned, and the
        // confirmation is on it now.
        await expectNoAxeViolationsInBothSchemes(page);

        // A seeded student, whose account this teacher did not make.
        await picker.selectOption({ label: 'student1' });
        await page.locator('#reset-password-password').fill('taken over');
        await page.getByTestId('reset-password-button').click();
        // The notice and its announcement both say it; either shows it was said.
        await expect(
            page
                .getByText(/only change the password of an account you created/)
                .first(),
        ).toBeVisible({ timeout: 30_000 });
        await expect(changed).toHaveCount(0);
    } finally {
        await context.close();
    }
});
