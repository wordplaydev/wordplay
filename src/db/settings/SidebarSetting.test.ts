import { validate } from '#db/settings/SidebarSetting.ts';
import { expect, test } from 'vitest';

const defaults = { width: 300, minWidth: 100, maxWidth: 600 };

test.each([
    // From when shown was a setting of its own: someone chose it.
    [true, { shown: true, width: 300, chosen: true }],
    [false, { shown: false, width: 300, chosen: true }],
    // Stored before anything recorded who chose: it stays as they left it.
    [
        { shown: false, width: 250 },
        { shown: false, width: 250, chosen: true },
    ],
    // Never touched: the sidebar may still decide for itself.
    [
        { shown: true, width: 250, chosen: false },
        { shown: true, width: 250, chosen: false },
    ],
    [
        { shown: true, width: 9999, chosen: true },
        { shown: true, width: 600, chosen: true },
    ],
    ['open', undefined],
    [{ shown: 'yes', width: 250 }, undefined],
])('%j is read as %j', (stored, state) => {
    expect(validate(stored, defaults)).toEqual(state);
});
