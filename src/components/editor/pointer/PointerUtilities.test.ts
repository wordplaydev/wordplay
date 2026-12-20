import Project from '#db/projects/Project.ts';
import { AssignmentPoint, InsertionPoint } from '#edit/drag/Drag.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Bind from '#nodes/Bind.ts';
import ListLiteral from '#nodes/ListLiteral.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import Source from '#nodes/Source.ts';
import { must } from '#util/nullable.ts';
import createAxes from '#components/editor/util/axes.ts';
import { describe, expect, test } from 'vitest';
import {
    getEmptyInsertionPoint,
    getBracketInsertionPoint,
    getEdgeItem,
    itemEdge,
    programEdgeIndex,
} from './PointerUtilities.ts';

function project(code: string) {
    const source = new Source('test', code);
    return {
        source,
        context: Project.make(
            null,
            'test',
            source,
            [],
            DefaultLocale,
        ).getContext(source),
    };
}

test('an unset field offers an assignment point for a run that fits', () => {
    // Regressed in fd140c343: the candidate became a run (Node[]) and the
    // field was asked whether it allows the array, which no field does, so no
    // empty single-value field in blocks mode could ever receive a drop.
    // A function input is a bind with no value; `a•#` alone would be an is-test.
    const { source, context } = project('ƒ f(a) 1');
    const bind = must(source.find(Bind), 'a bind');
    const one = must(source.find(NumberLiteral), 'a number');
    const point = getEmptyInsertionPoint(bind, 'value', [one], context);
    expect(point).toBeInstanceOf(AssignmentPoint);
    expect(point instanceof AssignmentPoint && point.field).toBe('value');
});

test('an empty list offers an insertion point at its start', () => {
    const { source, context } = project('[]\n1');
    const list = must(source.find(ListLiteral), 'a list');
    const one = must(source.find(NumberLiteral), 'a number');
    const point = getEmptyInsertionPoint(list, 'values', [one], context);
    expect(point).toBeInstanceOf(InsertionPoint);
    expect(point instanceof InsertionPoint && point.index).toBe(0);
});

test('a root block dropped on an empty program replaces the program', () => {
    const { source, context } = project('');
    const other = new Source('other', '1\n2');
    const point = getEmptyInsertionPoint(
        source.expression.expression,
        'statements',
        [other.expression.expression],
        context,
    );
    expect(point).toBeInstanceOf(AssignmentPoint);
    expect(point instanceof AssignmentPoint && point.field).toBe('expression');
});

test('a pointer over no node is at the start or the end of the program', () => {
    // Below (or beside) the statements appends; above their start prepends.
    expect(programEdgeIndex(3, 100, 400)).toBe(3);
    expect(programEdgeIndex(3, 100, 40)).toBe(0);
    // No list to measure against (an empty program) is the end, which is 0.
    expect(programEdgeIndex(0, undefined, 40)).toBe(0);
});

describe('the edges of a list item insert and its middle replaces', () => {
    test.each([
        [100, 'before'],
        [107, 'before'],
        [108, undefined],
        [122, undefined],
        [123, 'after'],
        [130, 'after'],
    ] as const)('at %i of 100 to 130', (pointer, edge) => {
        expect(itemEdge(100, 130, pointer)).toBe(edge);
    });

    test('the right side of an item is before it in right-to-left code', () => {
        const container = { left: 0, right: 400, top: 0, bottom: 400 };
        const axes = createAxes('horizontal-tb', 'rtl', container);
        const item = { left: 100, right: 130, top: 0, bottom: 20 };
        const { inlineStart, inlineEnd } = axes.rect(item);
        expect(
            itemEdge(inlineStart, inlineEnd, axes.point(128, 10).inline),
        ).toBe('before');
        expect(
            itemEdge(inlineStart, inlineEnd, axes.point(102, 10).inline),
        ).toBe('after');
    });
});

test("a list's brackets insert at its ends, and another list replaces it", () => {
    const source = new Source('test', '[1 2 3]');
    const list = must(
        source.nodes().find((node) => node instanceof ListLiteral),
        'a list',
    );
    const note = [NumberLiteral.make(5)];
    expect(getBracketInsertionPoint(source, list.open, note)?.index).toBe(0);
    expect(getBracketInsertionPoint(source, list.close, note)?.index).toBe(3);
    expect(
        getBracketInsertionPoint(source, list.open, [ListLiteral.make([])]),
    ).toBeUndefined();
    expect(
        getBracketInsertionPoint(source, list.values[0], note),
    ).toBeUndefined();
});

test.each([
    ["['do' 're']", 'do', "'do'"],
    ['[1 3]', '3', '3'],
    ['[a b]', 'b', 'b'],
    // Something with parts has no edges of its own: its parts are drop targets.
    ['[(1 + 2) 3]', '(', undefined],
    ['[[1] 3]', '[', undefined],
])('in %s, %s is part of the item %s', (code, text, item) => {
    const { source } = project(code);
    const leaf = must(
        source.leaves().find((token) => token.getText() === text),
        `a token ${text}`,
    );
    expect(getEdgeItem(source, leaf)?.toWordplay()).toBe(item);
});
