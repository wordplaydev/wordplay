import { expect, test } from 'vitest';
import { withoutAddedItalics } from './addedItalics';

test.each([
    [
        'Press Enter to start',
        'Presiona /Enter/ para comenzar',
        'Presiona Enter para comenzar',
    ],
    ['Press Enter to start', 'اضغط /Enter/ لتبدأ', 'اضغط Enter لتبدأ'],
    [
        'Shift swaps 🪵 🧱 · j hops up to reach',
        '/Shift/ zamienia 🪵 🧱 · /j/ skacze w górę',
        'Shift zamienia 🪵 🧱 · j skacze w górę',
    ],
    [
        'the song is The Star-Spangled Banner',
        'est /The Star-Spangled Banner/ —',
        'est The Star-Spangled Banner —',
    ],
    ['Press Enter', '(/Enter/)', '(Enter)'],
    // Scripts that put no space after a name.
    ['Choose the Text tab', '/テキスト/タブを選んで', 'テキストタブを選んで'],
    [
        'Choose the Text tab',
        '먼저 /텍스트/를 고르세요',
        '먼저 텍스트를 고르세요',
    ],
    // Slashes between words are the translation's own.
    ['Ask them', '问他/她/它吧', '问他/她/它吧'],
    ['read the message', 'קרא/י את ההודעה/ות', 'קרא/י את ההודעה/ות'],
    // English had a slash, so the translation's slashes may be real.
    ['half is 1/2', 'la mitad es 1/2', 'la mitad es 1/2'],
    ['this and/or that', 'esto y/o /eso/', 'esto y/o /eso/'],
    [
        'see https://wordplay.dev',
        'ver https://wordplay.dev',
        'ver https://wordplay.dev',
    ],
    // Not spans at all.
    ['a b', 'a / b', 'a / b'],
    ['a b', 'a // b', 'a // b'],
    ['no slashes', 'sin barras', 'sin barras'],
])('%s → %s', (original, translated, expected) => {
    expect(withoutAddedItalics(original, translated)).toBe(expected);
});
