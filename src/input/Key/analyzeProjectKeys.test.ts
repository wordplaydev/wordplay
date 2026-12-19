import { expect, test, vi } from 'vitest';
import Project from '#db/projects/Project.ts';
import Source from '#nodes/Source.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import { Locales } from '#db/Database.ts';
import { readProjects } from '../../examples/readProjects';
import analyzeProjectKeys, { type KeyAnalysis } from './analyzeProjectKeys';

// Every test here builds a Project, and the first one to run in a worker pays for
// constructing the basis (~1.5s). That lands on a different test each run, so the
// allowance is set for the file rather than for whichever test happened to be first.
vi.setConfig({ testTimeout: 60000 });

function analyze(code: string): KeyAnalysis {
    const project = Project.make(
        'p',
        'name',
        new Source('main', code),
        [],
        DefaultLocale,
    );
    return analyzeProjectKeys(project);
}

/** The canonical keys found, sorted, or the kind when not specific. */
function keys(code: string): string[] | string {
    return describeAnalysis(analyze(code));
}

/** Keys when we bounded them; otherwise the kind, with any keys an unbounded
 *  analysis still proved, since those are what the pad offers. */
function describeAnalysis(analysis: KeyAnalysis): string[] | string {
    if (analysis.kind === 'specific') return Array.from(analysis.keys).sort();
    if (analysis.kind === 'unbounded' && analysis.keys.size > 0)
        return `unbounded:${Array.from(analysis.keys).sort().join(',')}`;
    return analysis.kind;
}

test('A literal filter names its key', () => {
    expect(keys(`Key('ArrowRight' ⊤)`)).toEqual(['ArrowRight']);
});

test('A localized key name canonicalizes', () => {
    // Programs see localized names ('Space'), but the stage dispatches ' '.
    expect(keys(`Key('Space')`)).toEqual([' ']);
});

test('Comparisons against a bound stream collect their literals', () => {
    expect(
        keys(`
key: Key()
message: '' … ∆ key … (key = 'ArrowLeft') ? 'left' ((key = 'ArrowRight') ? 'right' message)`),
    ).toEqual(['ArrowLeft', 'ArrowRight']);
});

test('Inequality comparisons count too', () => {
    expect(
        keys(`
key: Key()
n: 0 … ∆ key … (key ≠ 'Enter') ? n (n + 1)`),
    ).toEqual(['Enter']);
});

test('A key passed to a function is followed into its parameter', () => {
    // The Heart Attack shape: the comparison happens in a helper, against
    // the parameter rather than the stream.
    expect(
        keys(`
ƒ respond(k•'') (k = 'ArrowLeft') ? 'left' ((k = 'Space') ? 'jump' 'none')
key: Key()
out: '' … ∆ key … respond(key)`),
    ).toEqual([' ', 'ArrowLeft']);
});

test('A key compared to a structure field collects every construction', () => {
    // The Chimes shape: keys live in a table of data, not in the comparison.
    expect(
        keys(`
•Chime(degree•# key•'')
chimes•[Chime]: [Chime(1 'a') Chime(2 's') Chime(3 'd')]
key: Key()
hit: ø … ∆ key … chimes.find(ƒ(c•Chime) c.key = key)`),
    ).toEqual(['a', 'd', 's']);
});

test('A computed structure field is unbounded, but keeps the keys it proved', () => {
    // One of the two chimes is built from a computed name, so the field can't
    // bound the key set — but 'a' is still provably compared against, and
    // offering it beside the keyboard beats offering nothing.
    expect(
        keys(`
•Chime(key•'')
letter: 'a'
chimes•[Chime]: [Chime('a') Chime(letter)]
key: Key()
hit: ø … ∆ key … chimes.find(ƒ(c•Chime) c.key = key)`),
    ).toBe('unbounded:a');
});

test('A stream only observed for change is any-key', () => {
    expect(keys(`flap: ∆ Key()`)).toBe('any');
});

test('A bound stream whose value is never read is any-key', () => {
    expect(keys(`key: Key()\nn: 0 … ∆ key … n + 1`)).toBe('any');
});

test('Specific keys win over an any-key use of the same stream', () => {
    expect(
        keys(`
key: Key()
n: 0 … ∆ key … (key = 'a') ? n + 1 n`),
    ).toEqual(['a']);
});

test('A list of literals asked whether it has the key bounds it', () => {
    expect(keys(`vowel: ['a' 'e' 'i'].has(Key())`)).toEqual(['a', 'e', 'i']);
});

test('Substring matching on the key is unbounded', () => {
    // `has` on text is substring matching, so the real key set is every key
    // whose name contains the substring.
    expect(keys(`arrow: Key().has('Arrow')`)).toBe('unbounded');
});

test('Using the key as an index is unbounded', () => {
    // The Adventure shape: any key could be a lookup.
    expect(
        keys(`
options: {'1': 'north' '2': 'south'}
key: Key()
choice: '' … ∆ key … options{key} ?? ''`),
    ).toBe('unbounded');
});

test('Displaying the key is unbounded', () => {
    expect(keys(`key: Key()\nPhrase(key)`)).toBe('unbounded');
});

test('Placement contributes the keys the stage maps for it', () => {
    const analysis = analyze(`Phrase('a' place: Placement())`);
    expect(analysis.kind).toBe('specific');
    if (analysis.kind !== 'specific') return;
    expect(analysis.keys.has('ArrowLeft')).toBe(true);
    expect(analysis.keys.has('ArrowUp')).toBe(true);
    expect(analysis.keys.has('=')).toBe(true);
});

test('Too many keys falls back to the keyboard', () => {
    const comparisons = 'abcdefghijklm'
        .split('')
        .map((letter) => `(key = '${letter}')`)
        .join(' | ');
    expect(
        keys(`
key: Key()
n: 0 … ∆ key … (${comparisons}) ? n + 1 n`),
    ).toBe('unbounded');
});

/** Each key's action, as the first name of the function it was traced to. */
function actions(analysis: KeyAnalysis): Record<string, string> {
    if (analysis.kind === 'any') return {};
    return Object.fromEntries(
        Array.from(analysis.actions, ([key, fun]) => [
            key,
            fun.names.getNames()[0] ?? '',
        ]),
    );
}

test('A key deciding a call to a creator function is labeled with it', () => {
    expect(
        actions(
            analyze(`
ƒ jump(n•#) n + 1
ƒ duck(n•#) n - 1
key: Key()
n: 0 … ∆ key … (key = 'j') ? jump(n) ((key = 'd') ? duck(n) n)`),
        ),
    ).toEqual({ j: 'jump', d: 'duck' });
});

test('An action is found through a helper the key is passed to', () => {
    // The Building Blocks shape: comparisons in a helper, against its parameter.
    expect(
        actions(
            analyze(`
ƒ jump(n•#) n + 1
ƒ press(n•# k•'') (k = 'Space') ? jump(n) n
key: Key()
n: 0 … ∆ key … press(n key)`),
        ),
    ).toEqual({ ' ': 'jump' });
});

test('A key leading to two different functions gets no label', () => {
    expect(
        actions(
            analyze(`
ƒ jump(n•#) n + 1
ƒ duck(n•#) n - 1
key: Key()
a: 0 … ∆ key … (key = 'j') ? jump(a) a
b: 0 … ∆ key … (key = 'j') ? duck(b) b
c: 0 … ∆ key … (key = 'j') ? jump(c) c`),
        ),
    ).toEqual({});
});

test('Calling a basis function, or no function, labels nothing', () => {
    expect(
        actions(
            analyze(`
key: Key()
n: 0 … ∆ key … (key = 'a') ? n.add(1) ((key = 'b') ? 2 ((key ≠ 'c') ? n 3))`),
        ),
    ).toEqual({});
});

test('A comparison combined with others labels nothing', () => {
    expect(
        actions(
            analyze(`
ƒ jump(n•#) n + 1
key: Key()
n: 0 … ∆ key … ((key = 'j') & (n < 3)) ? jump(n) n`),
        ),
    ).toEqual({});
});

test('A filtered stream labels nothing', () => {
    expect(actions(analyze(`ƒ go() 1\nn: Key('j') ? go() 0`))).toEqual({});
});

/**
 * The examples that motivated the key pad. These pin the analysis against
 * real programs rather than the reductions above, since each one combines
 * shapes in ways a hand-written case wouldn't.
 */
test.each([
    // Keys held in a table of data, reached through a helper's parameter.
    ['Chimes', ['a', 'd', 'f', 'g', 's']],
    // Comparisons in a helper, including 'Space' for the space bar.
    ['HeartAttack', [' ', 'ArrowLeft', 'ArrowRight', 'Enter']],
    // Only asks whether a key happened.
    ['HummingBird', 'any'],
    // Comparisons right beside the stream.
    ['SlideShow', ['ArrowLeft', 'ArrowRight']],
    ['Pounce', ['ArrowLeft', 'ArrowRight']],
    // A filter passed to the stream itself.
    ['ShowAndTell', ['ArrowRight']],
    // Guards on '1', '2', and '3' and then converts the key to a number to
    // index with. The conversion could involve any key, so the keyboard stays —
    // but the three it compares against are exactly what it's played with.
    ['Adventure', 'unbounded:1,2,3'],
    // Converts the key and compares the RESULT against a list access, so it
    // never compares the key itself to anything — there is no key to recover,
    // and it rightly keeps the keyboard alone.
    ['FrenchNumbers', 'unbounded'],
])('%s analyzes as expected', async (name, expected) => {
    const serialized = readProjects('examples').find(
        (example) => example.id === name,
    );
    expect(serialized, `example ${name} exists`).toBeDefined();
    if (serialized === undefined) return;
    const project = await Project.deserialize(Locales, serialized);
    const analysis = analyzeProjectKeys(project);
    expect(describeAnalysis(analysis)).toEqual(expected);
});

test('Building Blocks labels its keys with the functions they run', async () => {
    const serialized = readProjects('examples').find(
        (example) => example.id === 'BuildingBlocks',
    );
    expect(serialized).toBeDefined();
    if (serialized === undefined) return;
    const project = await Project.deserialize(Locales, serialized);
    const labels = actions(analyzeProjectKeys(project));
    // Arrows all call `move`; the pad shows them as arrows, but the analysis
    // still records what they do.
    expect(labels).toEqual({
        ArrowLeft: 'move',
        ArrowRight: 'move',
        ArrowUp: 'move',
        ArrowDown: 'move',
        ' ': 'use',
        Shift: 'swap',
        j: 'jump',
        Enter: 'newGame',
    });
});
