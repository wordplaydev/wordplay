import { expect, test } from 'vitest';
import DefaultLocale from '#locale/DefaultLocale.ts';
import type LocaleText from '#locale/LocaleText.ts';
import { namePageLinks } from './pageLinks';

/** es-MX, as far as these tests need it: its pages' headers. */
const Spanish: LocaleText = {
    ...DefaultLocale,
    ui: {
        ...DefaultLocale.ui,
        page: {
            ...DefaultLocale.ui.page,
            updates: {
                ...DefaultLocale.ui.page.updates,
                header: '$~Novedades',
            },
            learn: { ...DefaultLocale.ui.page.learn, header: '$~Aprender' },
        },
    },
};

const updates = DefaultLocale.ui.page.updates.header;

test("a link that is a page's name takes the page's name in the locale", () => {
    expect(
        namePageLinks(
            `We fixed the notes on the <${updates}@https://wordplay.dev/updates> page.`,
            'Corregimos las notas de la página <Actualizaciones@https://wordplay.dev/updates>.',
            DefaultLocale,
            Spanish,
        ),
    ).toBe(
        'Corregimos las notas de la página <Novedades@https://wordplay.dev/updates>.',
    );
});

test('a link that describes a page is left to the translation', () => {
    const translated =
        'Mira <la página de novedades@https://wordplay.dev/updates>.';
    expect(
        namePageLinks(
            'See <what changed@https://wordplay.dev/updates>.',
            translated,
            DefaultLocale,
            Spanish,
        ),
    ).toBe(translated);
});

test('links elsewhere, and to pages the source did not name, are untouched', () => {
    const translated =
        'Ver <GitHub@https://github.com/wordplaydev> y <Aprende@https://wordplay.dev/learn>.';
    expect(
        namePageLinks(
            `See <GitHub@https://github.com/wordplaydev> and <${updates}@https://wordplay.dev/updates>.`,
            translated,
            DefaultLocale,
            Spanish,
        ),
    ).toBe(translated);
});
