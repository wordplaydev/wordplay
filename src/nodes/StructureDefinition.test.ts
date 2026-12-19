import UnopenedDelimiter from '#conflicts/UnopenedDelimiter.ts';
import UnclosedDelimiter from '#conflicts/UnclosedDelimiter.ts';
import { DisallowedInputs } from '#conflicts/DisallowedInputs.ts';
import DuplicateName from '#conflicts/DuplicateName.ts';
import DuplicateTypeVariable from '#conflicts/DuplicateTypeVariable.ts';
import { IncompleteImplementation } from '#conflicts/IncompleteImplementation.ts';
import { MisplacedShare } from '#conflicts/MisplacedShare.ts';
import NotAnInterface from '#conflicts/NotAnInterface.ts';
import ClosedInterface from '#conflicts/ClosedInterface.ts';
import RequiredAfterOptional from '#conflicts/RequiredAfterOptional.ts';
import { conflictsIn, testConflict } from '#conflicts/TestUtilities.ts';
import { UnimplementedInterface } from '#conflicts/UnimplementedInterface.ts';
import { DB } from '#db/Database.ts';
import Project from '#db/projects/Project.ts';
import Caret from '#edit/caret/Caret.ts';
import { getEditsAt } from '#edit/menu/PossibleEdits.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import DefaultLocales from '#locale/DefaultLocales.ts';
import FunctionType from '#nodes/FunctionType.ts';
import NumberType from '#nodes/NumberType.ts';
import PropertyReference from '#nodes/PropertyReference.ts';
import Reference from '#nodes/Reference.ts';
import Source from '#nodes/Source.ts';
import StructureDefinition from '#nodes/StructureDefinition.ts';
import TypeVariables from '#nodes/TypeVariables.ts';
import Evaluator from '#runtime/Evaluator.ts';
import NumberValue from '#values/NumberValue.ts';
import { expect, test } from 'vitest';

function makeProject(code: string): Project {
    const source = new Source('test', code);
    return Project.make(null, 'test', source, [], DefaultLocale);
}

/** The number a static evaluation produced, so a test that expects one says so
 *  once rather than asserting the kind and then reading past the assertion. */
function numberOf(value: unknown): number {
    expect(value).toBeInstanceOf(NumberValue);
    if (!(value instanceof NumberValue))
        throw new Error('Expected a number value');
    return value.toNumber();
}

function evaluateStatic(code: string) {
    const project = makeProject(code);
    const evaluator = new Evaluator(
        project,
        DB,
        DefaultLocales.getLocales(),
        false,
    );
    const value = evaluator.getInitialValue();
    evaluator.stop();
    return value;
}

test.each([
    ['•Cat(a b)', '•Cat(a a)', StructureDefinition, DuplicateName],
    ['•Cat⸨T U⸩ ()', '•Cat⸨T T⸩ ()', TypeVariables, DuplicateTypeVariable],
    [
        '•Cat(a•# b•#:1)',
        '•Cat(a•#:1 b•#)',
        StructureDefinition,
        RequiredAfterOptional,
    ],
    [
        '•Animal() ( ƒ sound()•"" _)\n•Cat Animal() ( ƒ sound() "meow" )',
        '•Animal() ( ƒ sound()•"" _)\n•Cat Animal() ( ƒ speak() "meow" )',
        StructureDefinition,
        UnimplementedInterface,
        1,
    ],
    [
        '•Animal() ( ƒ sound()•"" _ ƒ smell() _)',
        '•Animal() ( ƒ sound()•"" _ ƒ smell() 1)',
        StructureDefinition,
        IncompleteImplementation,
        0,
    ],
    [
        '•Animal() ( ƒ sound()•"" _ ƒ smell() _)',
        '•Animal(name•"") ( ƒ sound()•"" _ ƒ smell() _)',
        StructureDefinition,
        DisallowedInputs,
        0,
    ],
    [
        // Multiple levels of interface should work
        `
        •Form() (
            ƒ die()•"" _
        )
          
        •Animal Form() (
            ƒ poop()•"" _
        )
          
        •Cat Animal() (
            ƒ die() "mew"
            ƒ poop() "ploit"
            ƒ meow() "meow"
        )
        `,
        // Multiple levels of interface should work
        `
        •Form() (
            ƒ die()•"" _
        )
          
        •Animal Form() (
            ƒ poop()•"" _
        )
          
        •Cat Animal() (
            ƒ die() "mew"
            ƒ meow() "meow"
        )
        `,
        StructureDefinition,
        UnimplementedInterface,
        2,
    ],
    // Interfaces must be structure definitions
    [
        `
        •Cat() (
            ƒ poop() _
        )
        •Boomy Cat()
        `,
        `
        •Cat() (
            ƒ poop() _
        )
        A: 5
        •Boomy A()
        `,
        StructureDefinition,
        NotAnInterface,
        1,
    ],

    // Interfaces must be interfaces
    [
        `
        •Cat() (
            ƒ poop() _
        )
        •Boomy Cat()
        `,
        `
        •Cat() (
            ƒ poop() "psssst"
        )
        •Boomy Cat()
        `,
        StructureDefinition,
        NotAnInterface,
        1,
    ],
    // A `↑` on a structure means something only at a source's root. Unlike a bind or a
    // function it is never a static member — `getStaticDefinitions` type-filters to those
    // two — so inside a structure it bound nothing and reported nothing (#1373).
    ['↑ •Inner()', '•S() (↑ •Inner())', StructureDefinition, MisplacedShare],
    // ...and the same inside a function.
    ['↑ •Inner()', 'ƒ() (↑ •Inner())', StructureDefinition, MisplacedShare],
])(
    '%s => no conflict, %s => conflict',
    (good, bad, node, conflict, number?) => {
        testConflict(good, bad, node, conflict, number);
    },
);

test('Passing a structure definition where a structure instance is expected is a type error', () => {
    // Regression: `StructureType.acceptsAll` used to silently unwrap
    // `StructureDefinitionType` into its inner `StructureType`, accepting
    // a bare definition reference as if it were an instance. The natural
    // example: `Phrase('hi' color: Color)` should not type-check because
    // `Color` (the definition) isn't a `Color` value — you'd write
    // `Color(50% 100 0°)` (or `Color.red`) to get an instance.
    const project = makeProject("Phrase('hi' color: Color)");
    project.analyze();
    const conflicted = Array.from(project.analyze().conflictedNodes.keys());
    expect(conflicted.length).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------
// Static functions and binds (`↑` modifier inside a structure block).
// ---------------------------------------------------------------------------

test('static bind and static function parse without conflicts', () => {
    const project = makeProject(
        '•Math() (\n\t↑ pi: 3.14\n\t↑ ƒ square(n•#) n · n\n)\n',
    );
    project.analyze();
    expect(Array.from(project.analyze().conflictedNodes.keys())).toEqual([]);
});

test('static bind value type-checks via the definition reference', () => {
    const project = makeProject('•Math() (\n\t↑ pi: 3.14\n)\nMath.pi');
    project.analyze();
    const source = project.getMain();
    const context = project.getContext(source);
    const prop = source
        .nodes()
        .find(
            (n): n is PropertyReference =>
                n instanceof PropertyReference && n.name?.getName() === 'pi',
        );
    expect(prop).toBeDefined();
    if (!prop) return;
    expect(prop.getType(context)).toBeInstanceOf(NumberType);
});

test('static function reference has function type', () => {
    const project = makeProject(
        '•Math() (\n\t↑ ƒ square(n•#) n · n\n)\nMath.square',
    );
    project.analyze();
    const source = project.getMain();
    const context = project.getContext(source);
    const prop = source
        .nodes()
        .find(
            (n): n is PropertyReference =>
                n instanceof PropertyReference &&
                n.name?.getName() === 'square',
        );
    expect(prop).toBeDefined();
    if (!prop) return;
    expect(prop.getType(context)).toBeInstanceOf(FunctionType);
});

test('static function referencing an instance input fails as UnknownName', () => {
    // `action` is an instance input — a static function shouldn't see it.
    const project = makeProject(
        "•State(action•'') (\n\t↑ ƒ shout() action\n)\n",
    );
    project.analyze();
    const conflicts = Array.from(
        project.analyze().conflictedNodes.keys(),
    ).filter(
        (node): node is Reference =>
            node instanceof Reference && node.name.getText() === 'action',
    );
    expect(conflicts.length).toBeGreaterThan(0);
});

test('static bind evaluates and is reachable through the definition', () => {
    const value = evaluateStatic('•Math() (\n\t↑ pi: 3.14\n)\nMath.pi');
    expect(numberOf(value)).toBeCloseTo(3.14);
});

test('static function evaluates through the definition', () => {
    const value = evaluateStatic(
        '•Math() (\n\t↑ ƒ square(n•#) n · n\n)\nMath.square(5)',
    );
    expect(numberOf(value)).toBe(25);
});

test('static function is also reachable through an instance', () => {
    const value = evaluateStatic(
        '•Math() (\n\t↑ ƒ square(n•#) n · n\n)\nm: Math()\nm.square(5)',
    );
    expect(numberOf(value)).toBe(25);
});

// A static member's closure is the structure definition value, whose `resolve` only
// exposes statics (it doubles as property access). These three cover the rest of the
// scope chain, which used to dead-end there: every name outside the structure raised a
// NameException at runtime while type-checking clean.
test('static function body can see a name bound outside the structure', () => {
    const value = evaluateStatic('n: 7\n•W() (\n\t↑ ƒ f() n\n)\nW.f()');
    expect(numberOf(value)).toBe(7);
});

test('static function body can see a global', () => {
    const value = evaluateStatic(
        '•W() (\n\t↑ ƒ f() Pose(opacity: 50%)\n)\nW.f()',
    );
    expect(value?.toString()).toContain('opacity: 0.5');
});

test('static function body can construct its own structure', () => {
    const value = evaluateStatic(
        '•W(size•#: 1m) (\n\t↑ ƒ f() W(3m)\n)\nW.f().size',
    );
    expect(numberOf(value)).toBe(3);
});

test('autocomplete on Definition.| suggests static members only', () => {
    const code = '•Math() (\n\t↑ pi: 3.14\n)\nMath.';
    const source = new Source('test', code);
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const caret = new Caret(source, code.length, undefined, undefined);
    const transforms = getEditsAt(project, caret, undefined, DefaultLocales);
    const suggested = transforms
        .map((t) => t.getNewNode(DefaultLocales)?.toWordplay() ?? '')
        .filter((s) => s.length > 0);
    expect(suggested).toContain('pi');
});

test('autocomplete on instance.| also suggests static members', () => {
    const code = '•Math() (\n\t↑ pi: 3.14\n)\nm: Math()\nm.';
    const source = new Source('test', code);
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const caret = new Caret(source, code.length, undefined, undefined);
    const transforms = getEditsAt(project, caret, undefined, DefaultLocales);
    const suggested = transforms
        .map((t) => t.getNewNode(DefaultLocales)?.toWordplay() ?? '')
        .filter((s) => s.length > 0);
    expect(suggested).toContain('pi');
});

test('autocomplete on Definition.| does not suggest a non-static instance bind', () => {
    // `pi` here is an INSTANCE bind (no ↑). `Math.pi` should not be a
    // suggestion — instance members aren't reachable from the definition.
    const code = '•Math() (\n\tpi: 3.14\n)\nMath.';
    const source = new Source('test', code);
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const caret = new Caret(source, code.length, undefined, undefined);
    const transforms = getEditsAt(project, caret, undefined, DefaultLocales);
    const suggested = transforms
        .map((t) => t.getNewNode(DefaultLocales)?.toWordplay() ?? '')
        .filter((s) => s.length > 0);
    expect(suggested).not.toContain('pi');
});

// One case per conflict this node raises, so a conflict reachable from several
// nodes is covered from each of them; see conflictCoverage.test.ts.
test('an unclosed StructureDefinition says so', () => {
    testConflict(
        "•Cat(name•'')",
        "•Cat(name•''",
        StructureDefinition,
        UnclosedDelimiter,
    );
});

test('a StructureDefinition whose ( was deleted is still one, and says so', () => {
    // Deleting it runs the name into the first input's, and they are told apart by
    // the name's being used elsewhere.
    testConflict(
        "•Cat(name•'')\nCat('a')",
        "•Catname•'')\nCat('a')",
        StructureDefinition,
        UnopenedDelimiter,
    );
});

// A creator's own interface is open; the three the stage draws by kind are closed, since a
// structure implementing one used to type-check and then vanish (a custom Form took the
// whole stage with it).
test.each([
    ['•Kind()\n•Spiral Kind()', '•Spiral Arrangement()'],
    ['•Kind()\n•Blob Kind()', '•Blob Form()'],
    ['•Kind()\n•Fuzz Kind()', '•Fuzz Effect()'],
])('no conflict for %s, conflict for %s', (good, bad) => {
    // The implementing structure is the second definition in each good program.
    testConflict(good, bad, StructureDefinition, ClosedInterface, 1, 0);
});

test('built-in arrangements, forms, and effects still draw', () => {
    expect(
        conflictsIn(
            `Stage([Group(Formation(ƒ(i _) Place(i × 1m 0m) 'line') [Shape(Circle(1m))])] effects: [Blur()])`,
        ),
    ).toEqual([]);
});
