import type { Locator } from '@playwright/test';

/**
 * The options a dropdown offers, or only those with the given value. Leaves
 * out anything inside `<selectedcontent>`, the browser's copy of the selected
 * option: WebKit 27.2 copies the whole list into it, so a bare `option` counts
 * every one twice.
 */
export function optionsOf(select: Locator, value?: string): Locator {
    const named = value === undefined ? 'option' : `option[value="${value}"]`;
    return select.locator(`${named}:not(selectedcontent option)`);
}
