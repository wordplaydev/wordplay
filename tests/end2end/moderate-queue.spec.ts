import { expect, test } from '../../playwright/pageErrors';
import { loginNewContext } from '../helpers/loginNewContext';

/**
 * The projects queue reads several projects at once and shows the rest without
 * a wait. Each of those is checked against the cloud before a decision about it
 * can be sent, which is what this follows: the submit control comes back for a
 * project that was read with an earlier one.
 */
test('a moderator passes from one project to the next read with it', async ({
    browser,
}) => {
    const mod = await loginNewContext(browser, 'moderator', 'password');
    try {
        await mod.page.goto('/en-US/moderate');
        const submit = mod.page.getByTestId('moderate-submit');
        const progress = mod.page.locator('.progress-counter');
        // Waits out the moderator claim and the first read.
        await expect(submit).toBeEnabled({ timeout: 30000 });
        const first = await progress.innerText();

        // The next project was read with the first, so what is known to be
        // waiting goes down by one, and it can be decided once it is confirmed.
        await mod.page.getByRole('button', { name: /skip/i }).click();
        await expect(progress).not.toHaveText(first);
        await expect(submit).toBeEnabled();
    } finally {
        await mod.context.close();
    }
});
