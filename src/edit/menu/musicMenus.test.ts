// First, for its side effect on module order; see Menu.test.ts.
import '#db/projects/Projects.ts';
import ConceptIndex from '#concepts/ConceptIndex.ts';
import Project from '#db/projects/Project.ts';
import Caret from '#edit/caret/Caret.ts';
import Menu, { RevisionSet } from '#edit/menu/Menu.ts';
import MenuAction from '#edit/menu/MenuAction.ts';
import { getEditsAt } from '#edit/menu/PossibleEdits.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import DefaultLocales from '#locale/DefaultLocales.ts';
import Borrow from '#nodes/Borrow.ts';
import Dimension from '#nodes/Dimension.ts';
import Doc from '#nodes/Doc.ts';
import ExpressionPlaceholder from '#nodes/ExpressionPlaceholder.ts';
import type Node from '#nodes/Node.ts';
import NoneLiteral from '#nodes/NoneLiteral.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import PropertyReference from '#nodes/PropertyReference.ts';
import Reference from '#nodes/Reference.ts';
import Source from '#nodes/Source.ts';
import Unit from '#nodes/Unit.ts';
import { must } from '#util/nullable.ts';
import { expect, test } from 'vitest';

const song = (notes: string, part = '') =>
    `melody: Track(${notes} instrument: Instrument.piano)\nbass: Track([1 3])\nStage([Music([melody bass ${part}] tempo: 120beats/min)])`;

/** The menu on a node, or on a field of it, as text: what leads, and what's grouped. */
function menuOn(
    code: string,
    find: (node: Node) => boolean,
    field: string | undefined = undefined,
) {
    const source = new Source('test', code);
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const node = must(source.nodes().find(find), 'the node');
    const position = field ? { parent: node, field, index: 0 } : undefined;
    const menu = new Menu(
        project,
        source,
        position ?? node,
        getEditsAt(
            project,
            new Caret(source, field ? 0 : node, undefined, undefined),
            position,
            DefaultLocales,
        ),
        [],
        undefined,
        ConceptIndex.make(project, DefaultLocales, undefined, undefined),
        [0, undefined],
        () => true,
    );
    const leading: string[] = [];
    const grouped: string[] = [];
    for (const item of menu.getOrganization()) {
        if (item instanceof MenuAction) continue;
        const into = item instanceof RevisionSet ? grouped : leading;
        for (const revision of item instanceof RevisionSet
            ? item.revisions
            : [item])
            if (!revision.isRemoval())
                into.push(
                    revision.getNewNode(DefaultLocales)?.toWordplay() ?? '',
                );
    }
    return { leading, grouped };
}

const isNumber = (node: Node) => node instanceof NumberLiteral;
const Digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

test('a rest leads with the notes that could replace it', () => {
    const { leading } = menuOn(
        song('[1 3 5 ø]'),
        (node) => node instanceof NoneLiteral,
    );
    expect(leading.slice(0, 9)).toEqual(Digits);
});

test('a note leads with the other notes, then a rest', () => {
    const { leading } = menuOn(song('[1 3 5 ø]'), isNumber);
    expect(leading.slice(0, 9)).toEqual([...Digits.slice(1), 'ø']);
});

test('a longer number is not offered a digit in front of it', () => {
    const { leading, grouped } = menuOn('a: 120', isNumber);
    expect([...leading, ...grouped]).not.toContain('0120');
    expect([...leading, ...grouped]).not.toContain('1120');
});

test('numerals nobody here counts in are grouped, not lost', () => {
    const { leading, grouped } = menuOn('a: 120', isNumber);
    expect(leading.join(' ')).not.toMatch(/[^\p{ASCII}π∞øƒ•∆←∑≤≥≠·÷⊤⊥…?]/u);
    expect(grouped.join(' ')).toMatch(/\p{Script=Arabic}|[٠-٩]|一/u);
});

test('a note leads with note lengths, with every other unit still reachable', () => {
    const { leading, grouped } = menuOn(
        song('[1 3 5 ø]'),
        (node) => node instanceof Unit,
        'numerator',
    );
    expect(leading).toContain('1𝅗𝅥');
    expect(leading.join(' ')).not.toMatch(/kg|cm/);
    expect(grouped.length).toBeGreaterThan(50);
});

test("a note's ▾ leads with a rest, where a rest can go", () => {
    const { leading } = menuOn(
        song('[1 3 5 ø]'),
        (node) => node instanceof Unit,
        'numerator',
    );
    expect(leading[0]).toBe('ø');
    const tempo = menuOn(
        'Music([Track([a])] tempo: 120)',
        (node) => node instanceof Unit,
        'numerator',
    );
    expect(tempo.leading).not.toContain('ø');
});

test('a tempo that already has the one unit that fits says so', () => {
    const { leading, grouped } = menuOn(
        song('[1]'),
        (node) => node instanceof Dimension && node.getName() === 'beats',
    );
    expect(leading).toEqual(['120beats/min']);
    expect(grouped.length).toBeGreaterThan(50);
});

test('a tempo with no unit leads with the unit that fits', () => {
    const { leading } = menuOn(
        'Music([Track([a])] tempo: 120)',
        (node) => node instanceof Unit,
        'numerator',
    );
    expect(leading).toEqual(['120beats/min']);
});

test('a tempo given a name first is offered the same', () => {
    const { leading } = menuOn(
        'tempo: 120\nMusic([Track([a])] tempo: tempo)',
        (node) => node instanceof Unit,
        'numerator',
    );
    expect(leading).toEqual(['120beats/min']);
});

test('a number where no unit is expected offers units by kind', () => {
    const { grouped, leading } = menuOn(
        'a: 5',
        (node) => node instanceof Unit,
        'numerator',
    );
    expect(grouped.length + leading.length).toBeGreaterThan(50);
});

test('a new part leads with a new track, then the parts there are', () => {
    const { leading } = menuOn(
        song('[1]', '_'),
        (node) => node instanceof ExpressionPlaceholder,
    );
    expect(leading[0]).toMatch(/^(Track|🎼|🎵|🎶)/u);
    expect(leading).toContain('melody');
    expect(leading).toContain('bass');
    expect(leading.filter((item) => item === leading[0])).toHaveLength(1);
});

test('a choice after a dot is written as a word', () => {
    const { leading, grouped } = menuOn(
        song('[1]'),
        (node) => node instanceof Reference && node.getName() === 'piano',
    );
    const offered = [...leading, ...grouped].join(' ');
    expect(offered).toContain('trumpet');
    expect(offered).not.toContain('🎺');
});

test('the left of a dot offers only what has the name on its right', () => {
    const source = new Source(
        'test',
        'Track([1] instrument: Instrument.piano)',
    );
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const context = project.getContext(source);
    const property = must(source.find(PropertyReference), 'property');
    const names = Reference.getPossibleReferences(
        undefined,
        property.structure,
        false,
        context,
    ).map((refer) => refer.definition);
    // Instrument's own members were offered here, which made `robot.piano`.
    expect(names.some((def) => def.hasName('robot'))).toBe(false);
    expect(names.some((def) => def.hasName('piano'))).toBe(false);
    // An empty list passed the two lines above, and was what the menu showed.
    expect(names.some((def) => def.hasName('Instrument'))).toBe(true);
});

test('a dot whose right side names nothing still offers what is in scope', () => {
    const source = new Source('test', 'count: 1\ncount.colr');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const property = must(source.find(PropertyReference), 'property');
    const names = Reference.getPossibleReferences(
        undefined,
        property.structure,
        false,
        project.getContext(source),
    ).map((refer) => refer.definition);
    expect(names.some((def) => def.hasName('count'))).toBe(true);
});

test("an import's name is one the other source shares, or one to type", () => {
    const main = new Source('start', '↓ band\n1');
    const band = new Source('band', '↑ tune: 1\nhidden: 2');
    const project = Project.make(null, 'test', main, [band], DefaultLocale);
    const borrow = must(main.find(Borrow), 'the import');
    const offered = getEditsAt(
        project,
        new Caret(main, 0, undefined, undefined),
        { parent: borrow, field: 'name', index: 0 },
        DefaultLocales,
    )
        .filter((revision) => !revision.isRemoval())
        .map((revision) => revision.getNewNode(DefaultLocales)?.toWordplay());
    // The sources themselves were offered, which made `↓ band.band`.
    expect(offered).toContain('tune');
    expect(offered).not.toContain('band');
    expect(offered).not.toContain('hidden');
    expect(offered).toContain('name');
});

test("a comment's plus offers what can end its text", () => {
    const source = new Source('start', '¶The tune.¶\nmelody: 1');
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const doc = must(source.find(Doc), 'the comment');
    const paragraph = must(doc.markup.paragraphs.at(-1), 'its text');
    // The first of the fields behind the one "+"; the comment in another
    // language is the other, and blocks-music.spec.ts opens both in one menu.
    const offered = getEditsAt(
        project,
        new Caret(source, 0, undefined, undefined),
        {
            parent: paragraph,
            field: 'segments',
            index: paragraph.getNodeSegments().length,
        },
        DefaultLocales,
    ).map((revision) => revision.getNewNode(DefaultLocales)?.toWordplay());
    expect(offered).toContain('*…*');
});

test("an import's name is replaced only by another its source shares", () => {
    const main = new Source('start', '↓ band.tune\nother: 1\n1');
    const band = new Source('band', '↑ tune: 1\n↑ beat: 2\nhidden: 3');
    const project = Project.make(null, 'test', main, [band], DefaultLocale);
    const name = must(must(main.find(Borrow), 'the import').name, 'its name');
    const offered = getEditsAt(
        project,
        new Caret(main, name, undefined, undefined),
        undefined,
        DefaultLocales,
    )
        .filter((revision) => !revision.isRemoval())
        .map((revision) => revision.getNewNode(DefaultLocales)?.toWordplay());
    expect(offered).toContain('beat');
    expect(offered).not.toContain('other');
    expect(offered).not.toContain('tune');
});
