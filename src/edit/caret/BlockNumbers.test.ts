import Project from '#db/projects/Project.ts';
import Caret from '#edit/caret/Caret.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Node from '#nodes/Node.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import Source from '#nodes/Source.ts';
import { describe, expect, test } from 'vitest';

/** Open `code` in blocks with the caret at `|`, or with the nth number
 *  selected, then apply each key in turn. `<` is Backspace and `>` is Delete.
 *  Returns the code with the caret shown as `|`, or a selection in `«»`. */
function press(code: string, keys: string, selected?: number): string {
    const index = code.indexOf('|');
    // The marker is cut out by its place: there is one, or none.
    let source = new Source(
        'test',
        index < 0 ? code : code.slice(0, index) + code.slice(index + 1),
    );
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const number = source.expression
        .nodes()
        .filter((node) => node instanceof NumberLiteral)[selected ?? 0];
    let caret = new Caret(
        source,
        selected === undefined || number === undefined ? index : number,
        undefined,
        undefined,
        undefined,
    );
    for (const key of keys) {
        const context = project.withSource(project.getMain(), source);
        const result =
            key === '<' || key === '>'
                ? caret.delete(context, key === '>', true)
                : caret.insert(key, true, context);
        if (result instanceof Caret) caret = result;
        else if (Array.isArray(result) && result[0] instanceof Source) {
            source = result[0];
            caret = result[1];
        }
    }
    const text = source.getCode().toString();
    const at = caret.position;
    if (at instanceof Node) {
        const [start, end] = source.getRange(at) ?? [0, 0];
        return `${text.slice(0, start)}«${text.slice(start, end)}»${text.slice(end)}`;
    }
    return typeof at === 'number'
        ? `${text.slice(0, at)}|${text.slice(at)}`
        : text;
}

describe('typing over a selected number in blocks', () => {
    test.each([
        ['[1 3 5]', '4', '[1 4| 5]'],
        ['[1 3 5]', '90', '[1 90| 5]'],
        ['[1 3 5]', 'ø', '[1 ø| 5]'],
        ['[1 3m 5]', '4', '[1 4|m 5]'],
        ['[1 3m 5]', '42', '[1 42|m 5]'],
        ['[1 80% 5]', '95', '[1 95|% 5]'],
        ['[1 120beats/min 5]', '90', '[1 90|beats/min 5]'],
    ])('%s then %s gives %s', (code, keys, expected) => {
        expect(press(code, keys, 1)).toBe(expected);
    });

    test('in text mode, the whole literal is still replaced', () => {
        const source = new Source('test', '[1 3m]');
        const project = Project.make(null, 'test', source, [], DefaultLocale);
        const number = source.expression
            .nodes()
            .filter((node) => node instanceof NumberLiteral)[1]!;
        const result = new Caret(
            source,
            number,
            undefined,
            undefined,
            undefined,
        ).insert('4', false, project);
        expect(
            Array.isArray(result) && result[0] instanceof Source
                ? result[0].getCode().toString()
                : undefined,
        ).toBe('[1 4]');
    });
});

describe('deleting beside list items in blocks', () => {
    test.each([
        // Backspace at the start of an item removes the one before; it never joins them.
        ['[1 3 |5 3]', '<', '[1 | 5 3]'],
        // Pressing again keeps going.
        ['[1 3 |5 3]', '<<', '[| 5 3]'],
        ['[1 3 |5 3]', '<<<', '[| 5 3]'],
        // Typing next fills the gap rather than extending a neighbor.
        ['[1 3 |5 3]', '<7', '[1 7| 5 3]'],
        ['[1 3| 5 3]', '<', '[1 | 5 3]'],
        ['[1 3| 5 3]', '<<', '[| 5 3]'],
        ['[1 3| 5 3]', '<7', '[1 7| 5 3]'],
        // Within a longer number, one digit at a time.
        ['[1 35| 3]', '<', '[1 3| 3]'],
        // Delete goes the other way.
        ['[1 3| 5 3]', '>', '[1 3 | 3]'],
        // Something with parts is selected first.
        ['[1 (3 + 4) |5]', '<', '[1 «(3 + 4)» 5]'],
        // A set is the same.
        ['{1 3 |5}', '<', '{1 | 5}'],
        // Inputs aren't list items, but must not be joined either.
        ['1 + 3 |5', '<', '1 + «3» 5'],
    ])('%s then %s gives %s', (code, keys, expected) => {
        expect(press(code, keys)).toBe(expected);
    });

    test.each([
        ['[1 3 5]', 1, '<', '[1 | 5]'],
        ['[1 3 5]', 1, '<<', '[| 5]'],
        ['[1 3 5]', 2, '<', '[1 3 |]'],
        ['[1 3 5]', 0, '<', '[| 3 5]'],
        ['[1]', 0, '<', '[|]'],
        ['[\n\t1\n\t3\n\t5\n]', 1, '<', '[\n\t1\n\t|\n\t5\n]'],
    ])(
        '%s with item %i selected then %s gives %s',
        (code, item, keys, expected) => {
            expect(press(code, keys, item)).toBe(expected);
        },
    );
});

test('pasting more than a number over a number is not folded into it', () => {
    const source = new Source('test', '[1 3m]');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const number = source.expression
        .nodes()
        .filter((node) => node instanceof NumberLiteral)[1]!;
    const result = new Caret(
        source,
        number,
        undefined,
        undefined,
        undefined,
    ).insert('5m', true, project);
    const code =
        Array.isArray(result) && result[0] instanceof Source
            ? result[0].getCode().toString()
            : source.getCode().toString();
    expect(code).not.toContain('5mm');
});

test("backspace at the start of a comment's line joins it to the one before", () => {
    expect(press('¶one\n|two¶\n1', '<')).toBe('¶one|two¶\n1');
});
