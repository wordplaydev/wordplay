import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { applyLocalization, mustTarget } from './applyLocalization.js';
import { targetOf, textAt } from './localeText.js';
import { splitParagraphs } from './paragraphs.js';

const none = { edits: {}, sources: {}, reviews: {} };

/** Every leaf that differs between two JSON values, as dotted paths. */
function changes(a: unknown, b: unknown, path = ''): string[] {
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b)
        return a === b ? [] : [path];
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap((key) =>
        changes(
            Reflect.get(a, key),
            Reflect.get(b, key),
            path === '' ? key : `${path}.${key}`,
        ),
    );
}

describe.each([
    ['tutorial', 'tutorial.'],
    ['tutorial-quick', 'tutorial-quick.'],
] as const)('a shipped %s', (document, prefix) => {
    const read = () =>
        JSON.parse(
            readFileSync(
                new URL(
                    `../../static/locales/es-MX/es-MX-${document}.json`,
                    import.meta.url,
                ),
                'utf8',
            ),
        );
    const lines: unknown[] = read().acts[0].scenes[0].lines;
    const line = lines.findIndex((each) => Array.isArray(each));
    const at = `acts.0.scenes.0.lines.${line}`;

    test('an edited line changes only that line’s words', () => {
        const root = read();
        const source = textAt(root, mustTarget(`${prefix}${at}.dialog`));
        const result = applyLocalization(
            { [document]: root },
            {},
            {
                ...none,
                edits: { [`${prefix}${at}.dialog`]: 'Uno.\n\nDos.' },
                sources: { [`${prefix}${at}.dialog`]: source ?? '' },
            },
        );
        expect(result.edits).toHaveLength(1);
        const [speaker, emotion] = read().acts[0].scenes[0].lines[line];
        expect(root.acts[0].scenes[0].lines[line]).toEqual([
            speaker,
            emotion,
            'Uno.',
            'Dos.',
        ]);
        for (const path of changes(read(), root))
            expect(path.startsWith(`${at}.`)).toBe(true);
    });

    test('an edited title changes only that title', () => {
        const root = read();
        applyLocalization(
            { [document]: root },
            {},
            {
                ...none,
                edits: {
                    [`${prefix}acts.0.title`]: 'Nuevo',
                    [`${prefix}acts.0.scenes.0.title`]: 'Otro',
                },
            },
        );
        expect(changes(read(), root)).toEqual([
            'acts.0.title',
            'acts.0.scenes.0.title',
        ]);
    });
});

const tutorial = () => ({
    acts: [
        {
            title: '$~Acto',
            scenes: [
                {
                    title: 'Escena',
                    subtitle: null,
                    lines: [
                        ['Phrase', 'happy', '$~Hola.', '$~Adiós.'],
                        null,
                        ['Phrase', 'sad', '$?Hello.', '$~Adiós.'],
                        { fit: 'Stage()' },
                    ],
                },
            ],
        },
    ],
});
const line = (index: number) =>
    `tutorial.acts.0.scenes.0.lines.${index}.dialog`;

describe('tutorial edits', () => {
    test('a line that moved is skipped, and its edit reported', () => {
        const root = tutorial();
        const result = applyLocalization(
            { tutorial: root },
            {},
            {
                ...none,
                edits: { [line(0)]: 'Buenas.', [line(1)]: 'Nada.' },
                sources: { [line(0)]: 'Otra línea.', [line(1)]: 'Pausa.' },
            },
        );
        expect(result.edits).toEqual([]);
        expect(result.skipped.map(({ key }) => key)).toEqual([
            line(0),
            line(1),
        ]);
        expect(root).toEqual(tutorial());
    });

    test('an untouched paragraph that is unwritten stays marked so', () => {
        const root = tutorial();
        applyLocalization(
            { tutorial: root },
            {},
            {
                ...none,
                edits: { [line(2)]: '$?Hello.\n\nHasta luego.' },
            },
        );
        expect(root.acts[0]!.scenes[0]!.lines[2]).toEqual([
            'Phrase',
            'sad',
            '$?Hello.',
            'Hasta luego.',
        ]);
    });

    test('an edit can’t create text, empty a line, or touch a performance', () => {
        const subtitle = applyLocalization(
            { tutorial: tutorial() },
            {},
            {
                ...none,
                edits: {
                    'tutorial.acts.0.scenes.0.subtitle': 'x',
                    [line(3)]: 'x',
                    'tutorial.acts.9.title': 'x',
                },
            },
        );
        expect(subtitle.skipped).toHaveLength(3);
        expect(() =>
            applyLocalization(
                { tutorial: tutorial() },
                {},
                {
                    ...none,
                    edits: { [line(0)]: '  ' },
                },
            ),
        ).toThrow();
    });

    test('a key that names no text in a tutorial is refused', () => {
        for (const key of [
            'tutorial.acts.0',
            'tutorial.acts.0.dialog',
            'tutorial.acts.0.scenes.0.lines.0.title',
            'tutorial.acts.0.performance.fit',
            'tutorial-other.acts.0.title',
        ])
            expect(targetOf(key), key).toBeUndefined();
    });
});

describe('approvals', () => {
    const locale = () => ({
        ui: {
            scalar: '$~hola',
            waiting: '$?hello',
            stale: '$!viejo',
            written: 'hecho',
            labels: ['$~uno', 'dos', '$~tres'],
        },
        output: { doc: ['$~Uno.', 'Con \\a\n\nb\\ código.'] },
    });
    const approve = (reviews: Record<string, string>) => {
        const root = locale();
        return {
            root,
            ...applyLocalization({ locale: root }, {}, { ...none, reviews }),
        };
    };

    test('take off only the machine translated mark', () => {
        const { root, reviews } = approve({
            'ui.scalar': 'hola',
            'ui.labels': 'uno\n\ndos\n\ntres',
            'output.doc': 'Uno.\n\nCon \\a\n\nb\\ código.',
        });
        expect(reviews).toHaveLength(3);
        expect(root.ui.scalar).toBe('hola');
        expect(root.ui.labels).toEqual(['uno', 'dos', 'tres']);
        expect(root.output.doc).toEqual(['Uno.', 'Con \\a\n\nb\\ código.']);
    });

    test('never approve changed, unwritten, or outdated text', () => {
        const { root, reviews, skipped } = approve({
            'ui.scalar': 'adiós',
            'ui.waiting': 'hello',
            'ui.stale': 'viejo',
            'ui.written': 'hecho',
            'ui.missing': 'nada',
        });
        expect(reviews).toEqual([]);
        // `written` has no mark to take off, so there is nothing to report.
        expect(skipped).toHaveLength(4);
        expect(root).toEqual(locale());
    });

    test('work in a tutorial and the changelog', () => {
        const root = tutorial();
        const updates = { entries: { e1: '$~Nuevo.' } };
        const result = applyLocalization(
            { tutorial: root, updates },
            {},
            {
                ...none,
                reviews: {
                    [line(0)]: '$~Hola.\n\n$~Adiós.',
                    [line(2)]: 'Hello.\n\nAdiós.',
                    'tutorial.acts.0.title': 'Acto',
                    'updates.entries.e1': 'Nuevo.',
                },
            },
        );
        expect(result.skipped.map(({ key }) => key)).toEqual([line(2)]);
        expect(root.acts[0]!.title).toBe('Acto');
        expect(root.acts[0]!.scenes[0]!.lines[0]).toEqual([
            'Phrase',
            'happy',
            'Hola.',
            'Adiós.',
        ]);
        expect(updates.entries.e1).toBe('Nuevo.');
    });

    test('a document can be approved and one paragraph of it edited', () => {
        const root = locale();
        const result = applyLocalization(
            { locale: root },
            {},
            {
                ...none,
                reviews: { 'output.doc': 'Uno.\n\nCon \\a\n\nb\\ código.' },
                edits: { 'output.doc.1': 'Dos.' },
            },
        );
        expect(result.skipped).toEqual([]);
        expect(root.output.doc).toEqual(['Uno.', 'Dos.']);
    });
});

test('a document edited as one text is still stored as its paragraphs', () => {
    const root = { output: { doc: ['$~Uno.', 'Dos.'] } };
    applyLocalization(
        { locale: root },
        {},
        {
            ...none,
            edits: { 'output.doc': 'A.\n\n\\x\n\ny\\\n\nB.' },
        },
    );
    expect(root.output.doc).toEqual(['A.', '\\x\n\ny\\', 'B.']);
});

test('a missing file is an error rather than a lost edit', () => {
    expect(() =>
        applyLocalization({}, {}, { ...none, edits: { 'ui.a': 'x' } }),
    ).toThrow();
});

test('blank lines inside an example don’t split a paragraph', () => {
    expect(splitParagraphs("a\n\n\\'it\n\n \\b\\ c'\n\nd\\ e\n\n\nf")).toEqual([
        'a',
        "\\'it\n\n \\b\\ c'\n\nd\\ e",
        'f',
    ]);
});
