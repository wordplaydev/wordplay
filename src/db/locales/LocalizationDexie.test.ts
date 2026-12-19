import { get } from 'svelte/store';
import { expect, test } from 'vitest';
import {
    approveLocaleText,
    commitLocaleEdit,
    durably,
    isApprovable,
    isApproved,
    localeEdits,
    localeReviews,
    unapproveLocaleText,
} from './LocalizationDexie';

test('an unchanged edit confirms nothing', async () => {
    expect(
        await commitLocaleEdit('es-MX', 'a.b', 'hola', 'hola', undefined),
    ).toBeUndefined();
    expect(
        await commitLocaleEdit('es-MX', 'a.b', 'adiós', 'hola', 'adiós'),
    ).toBeUndefined();
});

test('a changed edit is saved, and the official text again is a revert', async () => {
    expect(
        (await commitLocaleEdit('es-MX', 'a.b', 'adiós', 'hola', undefined))
            ?.kind,
    ).toBe('saved');
    expect(
        (await commitLocaleEdit('es-MX', 'a.b', 'hola', 'hola', 'adiós'))?.kind,
    ).toBe('reverted');
});

/** The store updates before the write, so a write that fails must put it back, or the page
 *  shows an edit a reload would lose. */
test('a failed write restores the edits it had optimistically shown', async () => {
    const before = new Map([['es-MX', new Map([['a.b', 'hola']])]]);
    localeEdits.set(new Map([['es-MX', new Map([['a.b', 'adiós']])]]));
    await expect(
        durably(() => Promise.reject(new Error('quota')), before, localeEdits),
    ).rejects.toThrow('quota');
    expect(get(localeEdits)).toBe(before);
    // The suite runs unisolated, so leave the shared store as it was found.
    localeEdits.set(new Map());
});

test('only a finished machine translation can be approved', () => {
    expect(isApprovable('$~hola')).toBe(true);
    expect(isApprovable(['$~Uno.', 'Dos.'])).toBe(true);
    // A tutorial line arrives joined, each paragraph with its own mark.
    expect(isApprovable('Uno.\n\n$~Dos.')).toBe(true);
    expect(isApprovable('hola')).toBe(false);
    expect(isApprovable('$?hello')).toBe(false);
    expect(isApprovable('$!viejo')).toBe(false);
    expect(isApprovable(['$~uno', '$?two'])).toBe(false);
});

test('an approval lasts until it is taken back or the text changes', async () => {
    const reviews = () => get(localeReviews).get('es-MX');
    const result = await approveLocaleText('es-MX', 'a.b', '$~hola');
    expect(result).toMatchObject({ kind: 'approved', text: 'hola' });
    expect(isApproved(reviews(), 'a.b', '$~hola')).toBe(true);
    expect(isApproved(reviews(), 'a.b', '$~buenas')).toBe(false);
    await unapproveLocaleText('es-MX', 'a.b');
    expect(isApproved(reviews(), 'a.b', '$~hola')).toBe(false);
});

test('approving a list and approving each of its elements agree', () => {
    const labels = ['$~uno', 'dos', '$~tres'];
    const whole = new Map([['l', 'uno\n\ndos\n\ntres']]);
    expect(isApproved(whole, 'l', labels)).toBe(true);
    expect(isApproved(whole, 'l.2', '$~tres')).toBe(true);
    const some = new Map([['l.0', 'uno']]);
    expect(isApproved(some, 'l', labels)).toBe(false);
    expect(isApproved(new Map([...some, ['l.2', 'tres']]), 'l', labels)).toBe(
        true,
    );
});
