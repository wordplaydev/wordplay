import {
    blankWhenOpened,
    isWellspringShown,
} from '#db/settings/WellspringSetting.ts';
import { expect, test } from 'vitest';

test.each([
    // No choice yet: open for a blank program, closed over code.
    [{ shown: true, width: 210, chosen: false }, true, true],
    [{ shown: true, width: 210, chosen: false }, false, false],
    // A choice wins either way.
    [{ shown: false, width: 210, chosen: true }, true, false],
    [{ shown: true, width: 210, chosen: true }, false, true],
])('%j with a blank program %s is shown %s', (state, blank, shown) => {
    expect(isWellspringShown(state, blank)).toBe(shown);
});

test('a project stays as blank as it was opened, until another is opened', () => {
    const opened = blankWhenOpened(undefined, 'a', () => true);
    expect(opened.blank).toBe(true);
    // The first statement arrives: still the project that was opened blank.
    expect(blankWhenOpened(opened, 'a', () => false)).toBe(opened);
    expect(blankWhenOpened(opened, 'b', () => false).blank).toBe(false);
});
