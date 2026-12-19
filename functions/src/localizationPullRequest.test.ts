import { expect, test } from 'vitest';
import {
    composeBody,
    composeTitle,
    MaxBodyLength,
} from './localizationPullRequest.js';

const common = {
    contributor: { uid: 'u', name: 'Someone', email: null },
    locale: 'es-MX',
    description: 'Read it all.',
    edits: [],
    reviews: [],
    skipped: [],
};

test('a title counts edits and approvals, and only what there is', () => {
    expect(composeTitle('es-MX', 1, 0)).toContain('(1 edit)');
    expect(composeTitle('es-MX', 7, 240)).toContain('(7 edits, 240 approved)');
    expect(composeTitle('es-MX', 0, 3)).toContain('(3 approved)');
});

test('a body never outgrows what GitHub accepts, and says what it dropped', () => {
    const body = composeBody({
        ...common,
        description: 'x'.repeat(5000),
        skipped: [{ key: 'tutorial.acts.0.title', kind: 'edit', text: 'Mine' }],
        edits: new Array(400).fill(0).map((_, index) => ({
            key: `ui.edit${index}`,
            sourceEnglish: 'e'.repeat(300),
            edited: 'x'.repeat(300),
            backtranslation: 'b'.repeat(300),
        })),
        reviews: new Array(5000).fill(0).map((_, index) => ({
            key: `ui.review${index}`,
            sourceEnglish: 'e'.repeat(300),
            text: 'x'.repeat(300),
        })),
    });
    expect(body.length).toBeLessThan(MaxBodyLength + 2000);
    expect(body).toMatch(/…and \d+ more/);
    expect(body).toContain('Mine');
    expect(body).toContain('</details>');
});

test('sections appear only when they have something in them', () => {
    const body = composeBody({
        ...common,
        reviews: [{ key: 'ui.a', sourceEnglish: 'a|b', text: 'á' }],
    });
    expect(body).toContain('a\\|b');
    expect(body).not.toContain('### Edits');
    expect(body).not.toContain('### Left out');
});

test('a backslash beside a pipe or backtick cannot break out of its cell', () => {
    const body = composeBody({
        ...common,
        reviews: [{ key: 'ui.a', sourceEnglish: 'a\\|b', text: '\\`c`\\' }],
    });
    expect(body).toContain('| a\\\\\\|b | \\\\\\`c\\`\\\\ |');
});
