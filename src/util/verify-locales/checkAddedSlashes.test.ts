import { expect, test } from 'vitest';
import DefaultLocale from '#locale/DefaultLocale.ts';
import checkAddedSlashes from '#util/verify-locales/checkAddedSlashes.ts';
import Log from '#util/verify-locales/Log.ts';

/** A locale whose empty submission message reads `text`. */
function localeWith(text: string) {
    const locale = structuredClone(DefaultLocale);
    locale.ui.page.localize.submitEmpty = text;
    return locale;
}

const repaired = (text: string) =>
    checkAddedSlashes(new Log(), DefaultLocale, localeWith(text), true).ui.page
        .localize.submitEmpty;

test('slashes a machine translation added to plain text are removed', () => {
    expect(repaired('$~Wähle den Tab /Text/, um zu schreiben.')).toBe(
        '$~Wähle den Tab Text, um zu schreiben.',
    );
});

test("a person's slashes are left alone", () => {
    expect(repaired('Wähle den Tab /Text/.')).toBe('Wähle den Tab /Text/.');
});

test('italics in formatted text are left alone', () => {
    const locale = structuredClone(DefaultLocale);
    const doc = ['$~Wähle /Text/.'];
    locale.node.Program.doc = doc;
    expect(
        checkAddedSlashes(new Log(), DefaultLocale, locale, true).node.Program
            .doc,
    ).toEqual(doc);
});
