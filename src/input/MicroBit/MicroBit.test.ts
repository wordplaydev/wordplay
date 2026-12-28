import { DB } from '#db/Database.ts';
import Project from '#db/projects/Project.ts';
import MicroBitButton from '#input/MicroBit/MicroBitButton.ts';
import MicroBitGesture from '#input/MicroBit/MicroBitGesture.ts';
import MicroBitTilt from '#input/MicroBit/MicroBitTilt.ts';
import {
    getGestureName,
    getMicroBitName,
    settledTilt,
    smoothTilt,
    toGravities,
    type MicroBitEvent,
} from '#input/MicroBit/MicroBitEvents.ts';
import {
    connectMicroBit,
    declineMicroBit,
    showMicroBitLights,
    MicroBitDeclinedStore,
    MicroBitDroppedStore,
    MicroBitStatusStore,
    MicroBitLinkingStore,
    releaseMicroBit,
    setMicroBitBoardFactory,
    type MicroBitConnectResult,
} from '#input/MicroBit/MicroBitSource.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import DefaultLocales from '#locale/DefaultLocales.ts';
import Source from '#nodes/Source.ts';
import { toStage } from '#output/Output/Stage.ts';
import { describeRows, countLit } from '#output/MicroBit/MicroBitLights.ts';
import Evaluator, { Mode } from '#runtime/Evaluator.ts';
import { must } from '#util/nullable.ts';
import { get } from 'svelte/store';
import { afterEach, expect, test } from 'vitest';

/** What a program sees from a micro:bit, with no board: every event is handed to the streams directly, or through a fake board. */

const evaluators: Evaluator[] = [];
afterEach(() => {
    for (const evaluator of evaluators.splice(0)) evaluator.stop();
    setMicroBitBoardFactory(undefined);
});

function start(code: string) {
    const source = new Source('test', code);
    const project = Project.make(null, 'test', source, [], DefaultLocale);
    const evaluator = new Evaluator(project, DB, [DefaultLocale]);
    evaluators.push(evaluator);
    evaluator.start();
    return {
        evaluator,
        value: () => evaluator.getLatestSourceValue(source)?.toString(),
    };
}

/** A board that never touches Bluetooth: the test says what it senses and how a connect turns out. */
function fakeBoard(result: MicroBitConnectResult = 'connected') {
    const board: {
        emit: (event: MicroBitEvent) => void;
        connected: (connected: boolean) => void;
        shown: boolean[][][];
        names: (string | null)[];
    } = {
        emit: () => undefined,
        connected: () => undefined,
        shown: [],
        names: [],
    };
    setMicroBitBoardFactory(async (emit, connected) => {
        board.emit = emit;
        board.connected = connected;
        return {
            connect: async (name: string | null) => {
                board.names.push(name);
                return result;
            },
            disconnect: async () => board.connected(false),
            showLights: async (matrix: boolean[][]) => {
                board.shown.push(matrix);
            },
        };
    });
    return board;
}

test('a button is up until the board says otherwise, so a program runs without one', () => {
    const { evaluator, value } = start("MicroBitButton('A')");
    expect(value()).toBe('⊥');
    const stream = must(
        evaluator.getBasisStreamsOfType(MicroBitButton)[0],
        'a MicroBitButton stream',
    );
    stream.react({ button: 'B', down: true });
    expect(value()).toBe('⊥');
    stream.react({ button: 'A', down: true });
    expect(value()).toBe('⊤');
    stream.react({ button: 'A', down: false });
    expect(value()).toBe('⊥');
});

test('a held button changes the stream once, though the board reports it twice', () => {
    const { evaluator } = start("MicroBitButton('logo')");
    const stream = must(
        evaluator.getBasisStreamsOfType(MicroBitButton)[0],
        'a MicroBitButton stream',
    );
    stream.react({ button: 'logo', down: true });
    stream.react({ button: 'logo', down: true });
    expect(stream.values.map((entry) => entry.value.toString())).toEqual([
        '⊥',
        '⊤',
    ]);
});

test('tilt starts lying flat and follows readings', () => {
    const { evaluator, value } = start('t: MicroBitTilt()\n[t.x t.y t.z]');
    expect(value()).toBe('[0 0 -1]');
    const stream = must(
        evaluator.getBasisStreamsOfType(MicroBitTilt)[0],
        'a MicroBitTilt stream',
    );
    stream.react({ x: 0.5, y: -0.25, z: -0.8 });
    evaluator.flush();
    expect(value()).toBe('[0.5 -0.25 -0.8]');
});

test('a gesture starts face up, repeats no orientation, and counts every shake', () => {
    const { evaluator, value } = start('MicroBitGesture()');
    expect(value()).toBe('"face up"');
    const stream = must(
        evaluator.getBasisStreamsOfType(MicroBitGesture)[0],
        'a MicroBitGesture stream',
    );
    stream.react('face up');
    expect(stream.values).toHaveLength(1);
    stream.react('shake');
    expect(value()).toBe('"shake"');
    // Two shakes with only "no gesture" between them arrive back to back, and each is a shake.
    stream.react('shake');
    expect(stream.values).toHaveLength(3);
});

test('gesture code 0 is no gesture, which is what stops a still board flapping', () => {
    expect(getGestureName(0)).toBeUndefined();
    expect(getGestureName(5)).toBe('face up');
    expect(getGestureName(11)).toBe('shake');
    expect(getGestureName(99)).toBeUndefined();
});

test('the board reports milli-g, and a program sees gravities', () => {
    expect(toGravities({ x: 0, y: 512, z: -1024 })).toEqual({
        x: 0,
        y: 0.512,
        z: -1.024,
    });
});

test('what a connected board senses reaches the streams', async () => {
    const board = fakeBoard();
    const { evaluator, value } = start(
        "[MicroBitButton('A') MicroBitGesture()]",
    );
    expect(await connectMicroBit()).toBe('connected');
    board.emit({ kind: 'button', event: { button: 'A', down: true } });
    board.emit({ kind: 'gesture', gesture: 'face down' });
    expect(value()).toBe('[⊤ "face down"]');
    // A stopped program stops listening.
    evaluator.stop();
    board.emit({ kind: 'button', event: { button: 'A', down: false } });
    expect(
        evaluator
            .getBasisStreamsOfType(MicroBitButton)[0]
            ?.latest()
            ?.toString(),
    ).toBe('⊤');
});

test('tilt takes the newest smoothed reading once a frame, however fast the board talks', async () => {
    const board = fakeBoard();
    const { evaluator, value } = start('t: MicroBitTilt()\nt.x');
    await connectMicroBit();
    board.emit({ kind: 'acceleration', acceleration: { x: 0.1, y: 0, z: -1 } });
    board.emit({ kind: 'acceleration', acceleration: { x: 0.2, y: 0, z: -1 } });
    const stream = must(
        evaluator.getBasisStreamsOfType(MicroBitTilt)[0],
        'a MicroBitTilt stream',
    );
    stream.tick();
    evaluator.flush();
    // The first reading starts the average; the second moves it a fifth of the way.
    expect(value()).toBe('0.12');
    expect(stream.values).toHaveLength(2);
});

test('connecting says how it went, and the status follows the board', async () => {
    const board = fakeBoard('cancelled');
    expect(await connectMicroBit()).toBe('cancelled');
    expect(get(MicroBitStatusStore)).toBe('disconnected');
    board.connected(true);
    expect(get(MicroBitStatusStore)).toBe('connected');
    board.connected(false);
    expect(get(MicroBitStatusStore)).toBe('disconnected');
});

test('a browser without Bluetooth is told so, rather than asked for a board', async () => {
    setMicroBitBoardFactory(async () => {
        throw new Error('never built');
    }, false);
    expect(get(MicroBitStatusStore)).toBe('unsupported');
    expect(await connectMicroBit()).toBe('unsupported');
});

test('tilt replays from what was recorded, with no board', () => {
    const source = new Source('start', 't: MicroBitTilt()\nt.y');
    const first = new Evaluator(
        Project.make('p', 'p', source, [], DefaultLocale),
        DB,
        [DefaultLocale],
        true,
    );
    evaluators.push(first);
    first.getInitialValue();
    first.setMode(Mode.Play);
    must(
        first.getBasisStreamsOfType(MicroBitTilt)[0],
        'a MicroBitTilt stream',
    ).react({
        x: 0,
        y: 0.75,
        z: -0.5,
    });
    expect(first.hasInputHistory()).toBe(true);

    const second = new Evaluator(
        Project.make('p', 'p', source, [], DefaultLocale),
        DB,
        [DefaultLocale],
        true,
        first,
    );
    evaluators.push(second);
    second.getInitialValue();
    expect(
        must(
            second.getBasisStreamsOfType(MicroBitTilt)[0],
            'a MicroBitTilt stream',
        )
            .values.map((entry) => entry.value.toString())
            .at(-1),
    ).toContain('0.75');
});

test('smoothing follows a tilt and damps jitter', () => {
    let smoothed = smoothTilt(undefined, { x: 0, y: 0, z: -1 });
    for (let i = 0; i < 25; i++)
        smoothed = smoothTilt(smoothed, { x: 1, y: 0, z: -1 });
    // Half a second at fifty readings a second gets nearly all the way there.
    expect(smoothed.x).toBeGreaterThan(0.99);
    let jittery = smoothTilt(undefined, { x: 0, y: 0, z: -1 });
    for (let i = 0; i < 50; i++)
        jittery = smoothTilt(jittery, {
            x: i % 2 === 0 ? 0.05 : -0.05,
            y: 0,
            z: -1,
        });
    expect(Math.abs(jittery.x)).toBeLessThan(0.01);
});

test('a still board stops reporting, and a moved one reports in hundredths', () => {
    const reported = { x: 0.1, y: 0, z: -1 };
    expect(settledTilt(reported, { x: 0.11, y: -0.01, z: -0.99 })).toBe(
        undefined,
    );
    expect(settledTilt(reported, { x: 0.153, y: 0, z: -1 })).toEqual({
        x: 0.15,
        y: 0,
        z: -1,
    });
    expect(settledTilt(undefined, { x: 0.004, y: 0, z: -1 })).toEqual({
        x: 0,
        y: 0,
        z: -1,
    });
});

test('a board held still reports one tilt, not one per reading', async () => {
    const board = fakeBoard();
    const { evaluator } = start('MicroBitTilt()');
    await connectMicroBit();
    const stream = must(
        evaluator.getBasisStreamsOfType(MicroBitTilt)[0],
        'a MicroBitTilt stream',
    );
    for (let i = 0; i < 20; i++) {
        board.emit({
            kind: 'acceleration',
            acceleration: { x: i % 2 === 0 ? 0.01 : -0.01, y: 0, z: -1 },
        });
        stream.tick();
    }
    // The initial value and the first reading.
    expect(stream.values).toHaveLength(2);
});

test('closing the picker or running without holds until a board connects, and a drop is noticed', async () => {
    const board = fakeBoard('cancelled');
    expect(await connectMicroBit()).toBe('cancelled');
    expect(get(MicroBitDeclinedStore)).toBe(true);
    board.connected(true);
    expect(get(MicroBitDeclinedStore)).toBe(false);
    expect(get(MicroBitDroppedStore)).toBe(false);
    board.connected(false);
    expect(get(MicroBitDroppedStore)).toBe(true);
    declineMicroBit();
    expect(get(MicroBitDeclinedStore)).toBe(true);
    board.connected(true);
    expect(get(MicroBitDroppedStore)).toBe(false);
});

test('lights are five rows of five, with anything missing off and anything extra dropped', () => {
    const { evaluator, value } = start(
        'MicroBitLights([[⊤ ⊥ ⊤ ⊤ ⊤ ⊤] [⊥ ⊤] [] [] [] [⊤ ⊤ ⊤ ⊤ ⊤]])',
    );
    expect(value()).toBeDefined();
    const result = must(
        evaluator.getLatestSourceValue(evaluator.project.getMain()),
        'a value',
    );
    const stage = toStage(evaluator, result);
    const lights = must(stage?.getMicroBitLights()[0], 'a MicroBitLights');
    expect(lights.matrix).toEqual([
        [true, false, true, true, true],
        [false, true, false, false, false],
        [false, false, false, false, false],
        [false, false, false, false, false],
        [false, false, false, false, false],
    ]);
    expect(countLit(lights.matrix)).toBe(5);
    expect(describeRows(lights.matrix)).toBe('1 3 4 5, 2, –, –, –');
    expect(lights.getDescription(DefaultLocales)).toContain('5 lights on');
    // Lights take no place on stage, like Music and Say.
    expect(lights.occupiesSpace()).toBe(false);
});

test('a program that lights the display asks for a board', () => {
    const { evaluator } = start('MicroBitLights([[⊤]])');
    expect(evaluator.project.usesMicroBit()).toBe(true);
});

test('the board shows only the newest lights, and shows them again when it reconnects', async () => {
    const board = fakeBoard();
    const on = [[true, false, false, false, false]];
    const off = [[false, false, false, false, false]];
    // Asked before any board connects: nothing is sent yet.
    showMicroBitLights(on);
    expect(board.shown).toHaveLength(0);
    await connectMicroBit();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(board.shown).toEqual([on]);
    // The same lights again send nothing.
    showMicroBitLights([[true, false, false, false, false]]);
    showMicroBitLights(off);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(board.shown).toEqual([on, off]);
    board.connected(false);
    board.connected(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(board.shown).toEqual([on, off, off]);
});

test('a board is named from its serial number as its firmware names it', () => {
    // Amy's V2, whose Bluetooth picker showed BBC micro:bit [zotup] (#1515).
    expect(getMicroBitName(3250893978)).toBe('zotup');
    expect(getMicroBitName(0)).toBe('zuzuz');
    expect(getMicroBitName(-1)).toMatch(
        /^[zvgpt][uoiea][zvgpt][uoiea][zvgpt]$/,
    );
});

test('choosing a board in the picker says it is connecting until the connection settles', async () => {
    let chosen: () => void = () => undefined;
    let finish: (result: MicroBitConnectResult) => void = () => undefined;
    setMicroBitBoardFactory(async (_emit, connected, onChosen) => {
        chosen = onChosen ?? chosen;
        return {
            connect: () =>
                new Promise<MicroBitConnectResult>((resolve) => {
                    finish = (result) => {
                        connected(result === 'connected');
                        resolve(result);
                    };
                }),
            disconnect: async () => undefined,
            showLights: async () => undefined,
        };
    });
    const connecting = connectMicroBit();
    await Promise.resolve();
    await Promise.resolve();
    // The picker is open: nothing chosen yet.
    expect(get(MicroBitLinkingStore)).toBe(false);
    chosen();
    expect(get(MicroBitLinkingStore)).toBe(true);
    finish('connected');
    await connecting;
    expect(get(MicroBitLinkingStore)).toBe(false);
    expect(get(MicroBitStatusStore)).toBe('connected');
});

test('connecting right after setup asks for that board, and otherwise for any', async () => {
    const board = fakeBoard('cancelled');
    await connectMicroBit('zotup');
    await connectMicroBit();
    expect(board.names).toEqual(['zotup', null]);
});

test('letting go of a board for setup is not a drop-out', async () => {
    fakeBoard();
    await connectMicroBit();
    expect(get(MicroBitStatusStore)).toBe('connected');
    await releaseMicroBit();
    expect(get(MicroBitStatusStore)).toBe('disconnected');
    expect(get(MicroBitDroppedStore)).toBe(false);
});
