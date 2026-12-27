import { expect, test } from '../../playwright/pageErrors';
import {
    expectNoAxeViolationsInBothSchemes,
    expectNoHorizontalOverflow,
} from '../helpers/checkAccessibility';
import { getTestFirestore } from '../helpers/firestore';

/**
 * The donate page's cost calculator starts from the published usage counts
 * (`stats/public`, written daily by refreshUsageStats) and re-estimates as its
 * sliders move.
 */
test.beforeAll(async () => {
    await getTestFirestore()
        .doc('stats/public')
        .set({
            accounts: 3000,
            activeAccounts: 2140,
            classes: 40,
            students: 1200,
            firestore: { reads: 1_234_567, writes: 345_678, deletes: 0 },
            updated: Date.now(),
        });
});

test('the calculator starts from the published counts and re-estimates', async ({
    page,
}) => {
    await page.goto('/en-US/donate');
    const total = page.getByTestId('cost-total');
    await expect(total).toContainText('a month');

    // Forty classes of thirty, and everyone else active counted as creators.
    await expect(page.locator('#cost-classes')).toHaveValue('40');
    await expect(page.locator('#cost-students')).toHaveValue('30');
    await expect(page.locator('#cost-creators')).toHaveValue('900');
    await expect(page.getByText('1,234,567')).toBeVisible();

    const before = await total.textContent();
    await page.locator('#cost-classes').fill('800');
    await expect(total).not.toHaveText(before ?? '');

    await expectNoAxeViolationsInBothSchemes(page);
    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoHorizontalOverflow(page);
});
