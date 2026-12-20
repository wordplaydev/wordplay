import Project from '#db/projects/Project.ts';
import { must } from '#util/nullable.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Bind from '#nodes/Bind.ts';
import Evaluate from '#nodes/Evaluate.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import ListLiteral from '#nodes/ListLiteral.ts';
import Node from '#nodes/Node.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import Source from '#nodes/Source.ts';
import TextLiteral from '#nodes/TextLiteral.ts';
import Token from '#nodes/Token.ts';
import PropertyReference from '#nodes/PropertyReference.ts';
import Reference from '#nodes/Reference.ts';
import parseExpression from '#parser/parseExpression.ts';
import { toTokens } from '#parser/toTokens.ts';
import { expect, test } from 'vitest';
import {
    canVacate,
    dropNodeOnSource,
    getBlockingDropConflicts,
    getDropConflicts,
    InsertionPoint,
    isDropPermitted,
    isValidDropTarget,
    getWhole,
    resolvePermittedDropTarget,
    resolveStructuralReplacementTarget,
} from '#edit/drag/Drag.ts';

test.each([
    // Replace placeholder with rootless expression
    [
        ['1 + _'],
        () => parseExpression(toTokens('1')),
        (sources: Source[]) =>
            sources[0]!.nodes(
                (node): node is ExpressionPlaceholder =>
                    node instanceof ExpressionPlaceholder,
            )[0]!,
        '1 + 1',
    ],
    // Replace placeholder with expression from same source
    [
        ['1 + _\n2'],
        (sources: Source[]) =>
            must(
                must(sources[0]!.find(NumberLiteral, 1), 'NumberLiteral'),
                'NumberLiteral',
            ),
        (sources: Source[]) =>
            must(
                must(
                    sources[0]!.find(ExpressionPlaceholder),
                    'ExpressionPlaceholder',
                ),
                'ExpressionPlaceholder',
            ),
        '1 + 2\n',
    ],
    // Replace placeholder with expression from other source
    [
        ['1 + _', '2'],
        (sources: Source[]) =>
            must(sources[1]!.find(NumberLiteral), 'NumberLiteral'),
        (sources: Source[]) =>
            sources[0]!.nodes(
                (node): node is ExpressionPlaceholder =>
                    node instanceof ExpressionPlaceholder,
            )[0]!,
        '1 + 2',
        '',
    ],
    // Insertion rootless expression in source
    [
        ['[1 3 4 5]'],
        () => parseExpression(toTokens('2')),
        (sources: Source[]) => {
            const node = must(sources[0]!.find(ListLiteral), 'ListLiteral');
            return new InsertionPoint(
                node,
                'values',
                node.values,
                must(node.find(Token, 2), 'Token'),
                0,
                1,
            );
        },
        '[1 2 3 4 5]',
    ],
    // Insertion expression from source in expression
    [
        ['[1 3 4 5]\n2'],
        (sources) =>
            must(
                must(sources[0]!.find(NumberLiteral, 4), 'NumberLiteral'),
                'NumberLiteral',
            ),
        (sources) => {
            const node = must(sources[0]!.find(ListLiteral), 'ListLiteral');
            return new InsertionPoint(
                node,
                'values',
                node.values,
                must(node.find(Token, 2), 'Token'),
                0,
                1,
            );
        },
        '[1 2 3 4 5]\n',
    ],
    // Insert expression from other source in expression
    [
        ['[1 3 4 5]', '2'],
        (sources) =>
            must(
                must(sources[1]!.find(NumberLiteral), 'NumberLiteral'),
                'NumberLiteral',
            ),
        (sources) => {
            const node = must(sources[0]!.find(ListLiteral), 'ListLiteral');
            return new InsertionPoint(
                node,
                'values',
                node.values,
                must(node.find(Token, 2), 'Token'),
                0,
                1,
            );
        },
        '[1 2 3 4 5]',
        '',
    ],
    // Drop reaction with placeholders onto a typed bind. The dragged node is rootless (a palette
    // drop), so placeholders with a known type are filled with their default: the explicitly
    // boolean-typed condition `_•?` becomes `⊤`. The value placeholders' type can't be inferred
    // through Reaction, so they have no default and are left for the creator.
    [
        ['a•#: _'],
        () => parseExpression(toTokens('_ … _•? … _')),
        (sources) =>
            must(
                must(
                    sources[0]!.find(ExpressionPlaceholder),
                    'ExpressionPlaceholder',
                ),
                'ExpressionPlaceholder',
            ),
        'a•#: _ … ⊤ … _',
    ],
    // Drop list onto typed list
    [
        ['a•[#]: _'],
        () => parseExpression(toTokens('[]')),
        (sources) =>
            must(
                must(
                    sources[0]!.find(ExpressionPlaceholder),
                    'ExpressionPlaceholder',
                ),
                'ExpressionPlaceholder',
            ),
        'a•[#]: []',
    ],
    // Insert number into unit-typed number list, despite type error.
    [
        ['Place()'],
        () => parseExpression(toTokens('1')),
        (sources) => {
            const node = must(sources[0]!.find(Evaluate), 'Evaluate');
            return new InsertionPoint(
                node,
                'inputs',
                node.inputs,
                must(node.find(Token, 2), 'Token'),
                0,
                0,
            );
        },
        'Place(1)',
    ],
])(
    'Drop on %s should yield %s',
    (
        source: string[],
        dragged: (sources: Source[]) => Node,
        target: (sources: Source[]) => Node | InsertionPoint,
        mainExpected: string,
        supplementExpected?: string,
    ) => {
        const sources = source.map((s) => new Source('test', s));
        const project = Project.make(
            null,
            'test',
            sources[0]!,
            sources.slice(1),
            DefaultLocale,
        );

        const draggedNode: Node = dragged(sources);
        const targetNode: Node | InsertionPoint = target(sources);

        // Node targets must be structurally valid drop targets. (Insertion points carry their own
        // structural validity from detection, so isValidDropTarget doesn't apply to them.)
        if (!(targetNode instanceof InsertionPoint))
            expect(isValidDropTarget(project, [draggedNode], targetNode)).toBe(
                true,
            );

        const [newProject] = dropNodeOnSource(
            project,
            sources[0]!,
            [draggedNode],
            targetNode,
        ) ?? [undefined, undefined];

        // Assert that the new project matches expectations.
        expect(newProject).toBeDefined();
        expect(newProject?.getMain().toWordplay()).toBe(mainExpected);
        if (supplementExpected)
            expect(newProject?.getSupplements()[0]!.toWordplay()).toBe(
                supplementExpected,
            );
    },
);

test('getDropConflicts returns [] for a clean placeholder replacement', () => {
    const source = new Source('test', '1 + _');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('1'));
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    expect(
        getDropConflicts(project, source, [dragged], target).conflicts,
    ).toHaveLength(0);
});

test('getDropConflicts returns [] when a drop only leaves a placeholder behind (cross-source)', () => {
    const main = new Source('test', '1 + _');
    const supplement = new Source('other', '2');
    const project = Project.make(
        null,
        'test',
        main,
        [supplement],
        DefaultLocale,
    );
    // Drag the 2 from the other source onto the placeholder; the donor source is left with a
    // placeholder (a minor conflict), which must not count as a new conflict.
    const dragged = must(supplement.find(NumberLiteral), 'NumberLiteral');
    const target = must(
        must(main.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    expect(
        getDropConflicts(project, main, [dragged], target).conflicts,
    ).toHaveLength(0);
});

test('getDropConflicts no-ops for a stale target anchored outside the project (#1213)', () => {
    // Regression for #1213: a mid-drag project revision replaces the tree with new node identities,
    // leaving the drag stores pointing at old nodes. Simulate that with an insertion point anchored
    // to a list in a since-replaced (detached) tree; the guard must return no conflicts instead of
    // walking the mismatched tree and throwing.
    const source = new Source('test', '1');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = must(source.find(NumberLiteral), 'NumberLiteral');
    const detached = new Source('stale', '[1 3 4 5]');
    const staleList = must(detached.find(ListLiteral), 'ListLiteral');
    const target = new InsertionPoint(
        staleList,
        'values',
        staleList.values,
        must(staleList.find(Token, 2), 'Token'),
        0,
        1,
    );
    expect(() =>
        getDropConflicts(project, source, [dragged], target),
    ).not.toThrow();
    expect(
        getDropConflicts(project, source, [dragged], target).conflicts,
    ).toHaveLength(0);
});

test('getDropConflicts reports the conflict a type-erroring drop would introduce', () => {
    const source = new Source('test', 'Place()');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('1'));
    const node = must(source.find(Evaluate), 'Evaluate');
    const target = new InsertionPoint(
        node,
        'inputs',
        node.inputs,
        must(node.find(Token, 2), 'Token'),
        0,
        0,
    );
    // The drop is permitted (Place(1) is produced) but introduces a major conflict we can explain.
    expect(
        getDropConflicts(project, source, [dragged], target).conflicts.length,
    ).toBeGreaterThan(0);
});

test('a drop that creates an unknown name is permitted with a warning', () => {
    const source = new Source('test', '1 + _');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    // Dragging a reference to an undefined name onto the placeholder → `1 + saddf` → unknown name,
    // a semantic mistake the creator can repair in place, so the drop lands with a warning.
    const dragged = parseExpression(toTokens('saddf'));
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    expect(
        getBlockingDropConflicts(project, source, [dragged], target),
    ).toHaveLength(0);
    expect(isDropPermitted(project, source, [dragged], target)).toBe(true);
    // The conflict is still reported for feedback.
    expect(
        getDropConflicts(project, source, [dragged], target).conflicts.map(
            (c) => c.constructor.name,
        ),
    ).toContain('UnknownName');
});

test('a type-mismatch drop onto a placeholder lands there, warned', () => {
    const source = new Source('test', 'a•#: _');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    // Dropping text into a number-typed bind is a type mismatch — semantic, so it is permitted, and
    // because the target is an explicit placeholder slot, the release keeps it there rather than
    // elevating to a cleaner enclosing replacement.
    const dragged = parseExpression(toTokens('"hi"'));
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    expect(isDropPermitted(project, source, [dragged], target)).toBe(true);
    expect(
        getDropConflicts(project, source, [dragged], target).conflicts.map(
            (c) => c.constructor.name,
        ),
    ).toContain('IncompatibleType');
    expect(resolvePermittedDropTarget(project, source, [dragged], target)).toBe(
        target,
    );
});

test('a structurally invalid drop is still blocked', () => {
    // A number can never live in a Bind's names list — the grammar refuses it, whatever the types.
    const source = new Source('test', 'a: 1');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('2'));
    const target = must(source.find(Bind), 'Bind').names.names[0]!;
    expect(isDropPermitted(project, source, [dragged], target)).toBe(false);
    expect(
        resolvePermittedDropTarget(project, source, [dragged], target),
    ).not.toBe(target);
});

test('a palette drop fills typed placeholders with their defaults', () => {
    // A rootless dragged node = a Wellspring/Guide (palette) drop.
    const source = new Source('test', '_');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('Phrase(_)'));
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    const [newProject] = dropNodeOnSource(project, source, [dragged], target);
    // Phrase's text input default is an empty text literal, so no placeholder remains.
    expect(
        newProject
            .getMain()
            .nodes(
                (n): n is ExpressionPlaceholder =>
                    n instanceof ExpressionPlaceholder,
            ),
    ).toHaveLength(0);
});

test('a palette drop resolves an ambiguous slot to the first autocomplete pick', () => {
    // Group's layout slot is an abstract Arrangement; getDefaultExpression deterministically picks
    // the first concrete arrangement in basis order (Stack), matching the autocomplete top pick.
    const source = new Source('test', '_');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('Group(_ _)'));
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    const [newProject] = dropNodeOnSource(project, source, [dragged], target);
    // ⬇ is Stack (the first concrete arrangement in basis order); content is an empty list.
    expect(newProject.getMain().toWordplay()).toBe('Group(⬇() [])');
    expect(
        newProject
            .getMain()
            .nodes(
                (n): n is ExpressionPlaceholder =>
                    n instanceof ExpressionPlaceholder,
            ),
    ).toHaveLength(0);
});

test('an editor-internal move does not fill placeholders', () => {
    // The dragged Phrase is rooted in a source (not a palette drop), so its inner placeholder is
    // preserved when moved, rather than filled.
    const main = new Source('test', '_');
    const supplement = new Source('other', 'Phrase(_)');
    const project = Project.make(
        null,
        'test',
        main,
        [supplement],
        DefaultLocale,
    );
    const dragged = must(supplement.find(Evaluate), 'Evaluate');
    const target = must(
        must(main.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    const [newProject] = dropNodeOnSource(project, main, [dragged], target);
    expect(newProject.getMain().toWordplay()).toBe('Phrase(_)');
});

test('a palette drop leaves placeholders with no default alone', () => {
    // A bare placeholder dropped at the program root has an un-inferable AnyType, which has no
    // default, so it is left for the creator to fill.
    const source = new Source('test', '_');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('_'));
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    const [newProject] = dropNodeOnSource(project, source, [dragged], target);
    expect(newProject.getMain().toWordplay()).toBe('_');
});

test.each([
    // [type annotation, whether the default should also strictly type-check]
    // Empty map/structure defaults are intentionally loosely typed (e.g. `{:}` is `{_:_}`, which a
    // concrete `{#:#}` doesn't strictly accept), so we only require that a default *exists* there.
    ['_•#', true],
    ["_•''", true],
    ['_•?', true],
    ['_•ø', true],
    ['_•[#]', true],
    ['_•{#}', true],
    ['_•{#:#}', false],
    ['_•#|#m', true],
    ['_•Phrase', false],
    ['_•Group', false],
])(
    'a %s placeholder has a default expression that is reasonably typed',
    (code: string, strict: boolean) => {
        const source = new Source('test', code);
        const project = Project.make(null, 'test', source, [], DefaultLocale);
        const context = project.getContext(source);
        const placeholder = must(
            source.find(ExpressionPlaceholder),
            'ExpressionPlaceholder',
        );
        const type = placeholder.computeType(context);
        const def = ExpressionPlaceholder.getDefaultExpressions(
            placeholder,
            context,
            project.getLocales(),
        )[0];
        // A default must exist (this guards the structure-type resolution that lets named slots
        // like a Group's layout fill on drop).
        expect(def).toBeDefined();
        if (strict)
            expect(type.accepts(def!.getType(context), context)).toBe(true);
    },
);

test('dropping a structure into a wrong-typed function input elevates to a clean replacement', () => {
    // Group is not valid for Phrase's text input; the drop on `'a'` is permitted (semantic
    // conflicts warn), but the release prefers the conflict-free interpretation — replacing the
    // whole Phrase — over leaving a mismatched input behind.
    const source = new Source('test', "Phrase('a')");
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('Group(_ _)'));
    const target = must(
        must(source.find(TextLiteral), 'TextLiteral'),
        'TextLiteral',
    );
    expect(isDropPermitted(project, source, [dragged], target)).toBe(true);
    expect(
        getDropConflicts(project, source, [dragged], target).conflicts.map(
            (c) => c.constructor.name,
        ),
    ).toContain('IncompatibleInput');
    expect(resolvePermittedDropTarget(project, source, [dragged], target)).toBe(
        must(must(source.find(Evaluate), 'Evaluate'), 'Evaluate'),
    );
});

test('resolvePermittedDropTarget elevates a conflicted release on a function name to the enclosing call', () => {
    // The reported defect: in blocks mode the pointer over ⬇ resolves to the call's function name
    // (Evaluate.fun), where dropping Row() conflicts (a non-function in function position — a
    // CONFLICT rather than a structural rejection, so mid-drag structural resolution keeps the
    // name). The RELEASE must prefer the conflict-free interpretation: the whole ⬇() call, which
    // accepts a Row.
    const source = new Source('test', 'Group(⬇() [])');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('Row()'));
    // nodes() is post-order, so the inner ⬇() call is the first Evaluate; Group is the second.
    const stack = must(source.find(Evaluate, 0), 'Evaluate'); // the ⬇() call

    const fun = stack.fun; // the ⬇ Reference
    const resolved = resolvePermittedDropTarget(
        project,
        source,
        [dragged],
        fun,
    );
    expect(resolved).toBe(stack);
    if (resolved === undefined) return;
    const [newProject] = dropNodeOnSource(project, source, [dragged], resolved);
    expect(newProject.getMain().toWordplay()).toBe('Group(Row() [])');
});

test('resolvePermittedDropTarget lands warned when nothing near is conflict-free', () => {
    // An unknown name conflicts at every level of the chain; since semantic conflicts warn rather
    // than block, the release lands on the nearest permitted candidate with the warning riding
    // along, instead of refusing the drop.
    const source = new Source('test', 'Group(⬇() [])');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('saddf'));
    const fun = must(source.find(Evaluate, 0), 'Evaluate').fun;
    expect(resolvePermittedDropTarget(project, source, [dragged], fun)).toBe(
        fun,
    );
});

test('resolveStructuralReplacementTarget keeps a permitted direct target', () => {
    const source = new Source('test', '1 + _');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('2'));
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    expect(resolveStructuralReplacementTarget(project, [dragged], target)).toBe(
        target,
    );
});

test('resolveStructuralReplacementTarget does not elevate a permitted function-name replacement (rename)', () => {
    // Dropping a valid function name onto a call's name yields Group(Row() []), which is valid, so
    // the drop stays on the name and replaces just it — no elevation.
    const source = new Source('test', 'Group(⬇() [])');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const dragged = parseExpression(toTokens('Row')); // a bare function name
    const stack = must(source.find(Evaluate, 0), 'Evaluate'); // the ⬇() call
    const fun = stack.fun;
    expect(isDropPermitted(project, source, [dragged], fun)).toBe(true);
    expect(resolveStructuralReplacementTarget(project, [dragged], fun)).toBe(
        fun,
    );
});

/**
 * Dragging a RUN of sibling nodes. A run only exists where a list holds it, which
 * is what makes each of these well defined: it can move within its list, into
 * another list, or across sources, and it declines anywhere with a single slot.
 */

/** The values of the source's first list literal. */
function valuesOf(source: Source): Node[] {
    return must(source.find(ListLiteral), 'ListLiteral').values;
}

test('a run moves within its own list', () => {
    const source = new Source('test', '[1 2 3 4]');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const list = must(source.find(ListLiteral), 'ListLiteral');
    const values = valuesOf(source);
    // Take 1 and 2 and drop them after 4.
    const [newProject] = dropNodeOnSource(
        project,
        source,
        [values[0]!, values[1]!],
        new InsertionPoint(
            list,
            'values',
            list.values,
            undefined,
            undefined,
            4,
        ),
    );
    expect(newProject.getMain().toWordplay()).toBe('[3 4 1 2]');
});

test('a run replaces a single item of a list, one becoming several', () => {
    const source = new Source('test', '[1 2 9]');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const values = valuesOf(source);
    const [newProject] = dropNodeOnSource(
        project,
        source,
        [values[0]!, values[1]!],
        values[2]!,
    );
    expect(newProject.getMain().toWordplay()).toBe('[1 2]');
});

test('a run moves to another source, closing the gap it left', () => {
    const main = new Source('test', '[9]');
    const supplement = new Source('other', '[1 2 3]');
    const project = Project.make(
        null,
        'test',
        main,
        [supplement],
        DefaultLocale,
    );
    const donor = must(supplement.find(ListLiteral), 'ListLiteral');
    const target = must(main.find(ListLiteral), 'ListLiteral');
    const [newProject] = dropNodeOnSource(
        project,
        main,
        [donor.values[0]!, donor.values[1]!],
        new InsertionPoint(
            target,
            'values',
            target.values,
            undefined,
            undefined,
            0,
        ),
    );
    expect(newProject.getMain().toWordplay()).toBe('[1 2 9]');
    // The donor keeps only what wasn't dragged, with no gap where the run was.
    expect(newProject.getSupplements()[0]!.toWordplay()).toBe('[3]');
});

test('a run is not a valid drop target for a single slot', () => {
    // A binary evaluate's operand is one slot; several nodes have nothing to do
    // there, so the target never highlights and the drop never resolves.
    const source = new Source('test', '[1 2] + _');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const values = valuesOf(source);
    const target = must(
        must(source.find(ExpressionPlaceholder), 'ExpressionPlaceholder'),
        'ExpressionPlaceholder',
    );
    expect(isValidDropTarget(project, [values[0]!, values[1]!], target)).toBe(
        false,
    );
    // One node of the same run is fine there, which is what makes this a rule
    // about the run rather than about those nodes.
    expect(isValidDropTarget(project, [values[0]!], target)).toBe(true);
});

test('a run cannot be dropped onto itself', () => {
    const source = new Source('test', '[1 2 3]');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const values = valuesOf(source);
    expect(
        isValidDropTarget(project, [values[0]!, values[1]!], values[1]!),
    ).toBe(false);
});

test('a run of statements keeps its own line breaks when it moves', () => {
    const source = new Source('test', '1\n2\n3\n[]');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const block = source.expression.expression;
    const list = must(source.find(ListLiteral), 'ListLiteral');
    const [newProject] = dropNodeOnSource(
        project,
        source,
        [block.statements[0]!, block.statements[1]!],
        new InsertionPoint(
            list,
            'values',
            list.values,
            undefined,
            undefined,
            0,
        ),
    );
    // The run left no blank lines behind — removing its members one at a time
    // would have accumulated one line break per node onto what followed.
    expect(newProject.getMain().toWordplay()).toBe('3\n[1 2]');
});

test.each([
    // A bind's value is an expression, so a placeholder can stand in for it.
    ['a: 1', (source: Source) => source.find(NumberLiteral), true],
    // A list item is simply removed.
    ['[1 2]', (source: Source) => source.find(NumberLiteral), true],
    // Nothing can stand in for a bind's names: moving them would silently copy.
    ['a: 1', (source: Source) => source.find(Bind)?.names, false],
])('canVacate %s', (code, pick, expected) => {
    const source = new Source('test', code);
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const node = must(pick(source), 'a node');
    expect(canVacate(project, [node])).toBe(expected);
});

test('a node from outside the project can always be dragged, as a copy', () => {
    const source = new Source('test', '1');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const palette = must(
        new Source('palette', 'a: 1').find(Bind)?.names,
        'names',
    );
    expect(canVacate(project, [palette])).toBe(true);
});

test('a built-in structure value moves from one input to another', () => {
    // The slot it leaves is a typed placeholder, and the type the checker computes for
    // `Instrument.piano` prints as a name. Kept as computed, the program no longer printed to
    // what it was, and the drop was refused with nothing said.
    const source = new Source(
        'test',
        'melody: Track([1 3] instrument: Instrument.piano)\ndrums: Track([1 3] instrument: Instrument.drums)\nStage([Music([melody drums])])',
    );
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const [piano, drums] = source
        .nodes()
        .filter((node) => node instanceof PropertyReference);
    const target = resolvePermittedDropTarget(
        project,
        source,
        [must(piano, 'piano')],
        must(drums, 'drums'),
    );
    expect(target).toBe(drums);
    const [dropped] = dropNodeOnSource(
        project,
        source,
        [must(piano, 'piano')],
        must(drums, 'drums'),
    );
    expect(dropped.getMain().getCode().toString()).toContain(
        'drums: Track([1 3] instrument: Instrument.piano)',
    );
});

test('a release never climbs to something that holds what is dragged', () => {
    // A note released on its own track's instrument used to replace the track.
    const source = new Source(
        'test',
        'a: Track([1 3] instrument: Instrument.piano)\nb: Track([5] instrument: Instrument.drums)',
    );
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const note = must(source.find(NumberLiteral, 0), 'note');
    const own = must(source.find(PropertyReference, 0), 'own instrument');
    const other = must(source.find(PropertyReference, 1), 'other instrument');

    const onOwn = resolvePermittedDropTarget(project, source, [note], own);
    // Nor does it become the instrument, which no number can be.
    expect(onOwn).toBeUndefined();

    // Something large that doesn't hold it can still take it.
    const onOther = resolvePermittedDropTarget(project, source, [note], other);
    expect(onOther).toBe(source.find(Evaluate, 1));
});

test.each([
    // A value before a dot is its own block.
    ['scores: [1 2]\nscores.sorted().first()', 'scores', 0, 'scores'],
    // The name after it is the whole chain it finishes.
    [
        'scores: [1 2]\nscores.sorted().first()',
        'first',
        0,
        'scores.sorted().first()',
    ],
    // A kind of thing before a dot is part of what it names.
    [
        'Track([1] instrument: Instrument.piano)',
        'Instrument',
        0,
        'Instrument.piano',
    ],
    ['Track([1] instrument: Instrument.piano)', 'piano', 0, 'Instrument.piano'],
    [
        'Track([1] instrument: Instrument.piano)',
        'Track',
        0,
        'Track([1]instrument:Instrument.piano)',
    ],
])('in %s, pressing %s picks up %s', (code, name, nth, whole) => {
    const source = new Source('test', code);
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const pressed = must(
        source
            .nodes()
            .filter(
                (node) =>
                    node instanceof Reference && node.toWordplay() === name,
            )[nth],
        name,
    );
    expect(getWhole(project, pressed).toWordplay()).toBe(whole);
});
