import { get, writable, type Readable } from 'svelte/store';
import type { MicroBitEvent } from '#input/MicroBit/MicroBitEvents.ts';

/**
 * The one micro:bit a page talks to. Every MicroBit stream listens here, so a
 * board connected once serves every program on the page and survives the
 * evaluator being rebuilt on each edit. It is deliberately never disconnected
 * when its last listener leaves: reconnecting to a remembered board over
 * Bluetooth fails often enough (#1515) that dropping it between edits would
 * strand students mid-lesson.
 */

export type MicroBitStatus =
    /** This browser has no Web Bluetooth (Safari, Firefox). */
    'unsupported' | 'disconnected' | 'connecting' | 'connected';

/** What a connect attempt came to, so the start gate can say what happened. */
export type MicroBitConnectResult =
    'connected' | 'cancelled' | 'unsupported' | 'failed';

/** The board itself, as the connection library presents it. An interface so tests can stand in a fake. */
export interface MicroBitBoard {
    /** Open the browser's picker, showing only the board with this five-letter name when given one. */
    connect(name: string | null): Promise<MicroBitConnectResult>;
    disconnect(): Promise<void>;
    /** Show five rows of five lights on the board's display. */
    showLights(matrix: boolean[][]): Promise<void>;
}

/** Makes a board that reports what it senses, when it connects or drops, and
 *  when a board has been chosen in the picker and the connection is being made. */
export type MicroBitBoardFactory = (
    emit: (event: MicroBitEvent) => void,
    connected: (connected: boolean) => void,
    chosen?: () => void,
) => Promise<MicroBitBoard>;

function hasBluetooth(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

/** The library is only loaded once a page needs a board, keeping it off every page's bundle. */
const defaultFactory: MicroBitBoardFactory = async (emit, connected, chosen) =>
    (await import('#input/MicroBit/bluetoothBoard.ts')).createBluetoothBoard(
        emit,
        connected,
        chosen,
    );

let factory: MicroBitBoardFactory = defaultFactory;
let supported = hasBluetooth();
let board: Promise<MicroBitBoard> | undefined = undefined;
const listeners = new Set<(event: MicroBitEvent) => void>();
const status = writable<MicroBitStatus>(
    supported ? 'disconnected' : 'unsupported',
);

/** Whether a board is connected, for the start gate and the reconnect button. */
export const MicroBitStatusStore: Readable<MicroBitStatus> = status;

/** Whether a board has been chosen in the browser's picker and is being connected to.
 *  That takes seconds after the picker closes, so the gate and the card say so rather
 *  than sitting still as if the choice did nothing (#1515). */
const linking = writable(false);
export const MicroBitLinkingStore: Readable<boolean> = linking;

/** Whether this page has already asked for a board. The start gate asks once per page,
 * not on every edit, since each edit rebuilds the evaluator. */
const asked = writable(false);
export const MicroBitAskedStore: Readable<boolean> = asked;

/** Whether the student chose to run without a board, by closing the picker or
 *  pressing Run without. Cleared when a board connects, so a board that later
 *  drops out is offered again. */
const declined = writable(false);
export const MicroBitDeclinedStore: Readable<boolean> = declined;

/** Whether a board that was connected has since dropped out, which the stage
 *  says differently from a board never connected. */
const dropped = writable(false);
export const MicroBitDroppedStore: Readable<boolean> = dropped;

/** Keep running without a board until one connects. */
export function declineMicroBit(): void {
    declined.set(true);
}

/** The lights the page last asked for, sent again whenever a board connects. */
let wantedLights: { matrix: boolean[][]; signature: string } | undefined =
    undefined;
/** What the board last showed, and whether a write is on its way, so a burst of
 *  changes sends only the newest: a write takes about 60ms (#1515). */
let shownLights: string | undefined = undefined;
let sendingLights = false;

async function sendLights(): Promise<void> {
    if (sendingLights || board === undefined) return;
    sendingLights = true;
    try {
        while (
            wantedLights !== undefined &&
            wantedLights.signature !== shownLights &&
            get(status) === 'connected'
        ) {
            const { matrix, signature } = wantedLights;
            await (await board).showLights(matrix);
            shownLights = signature;
        }
    } catch {
        // A board that dropped mid-write shows them again when it reconnects.
        shownLights = undefined;
    } finally {
        sendingLights = false;
    }
}

/** Show these lights on the board, now if one is connected, or once one is. */
export function showMicroBitLights(matrix: boolean[][]): void {
    const signature = matrix
        .map((row) => row.map((on) => (on ? '1' : '0')).join(''))
        .join('/');
    if (wantedLights?.signature === signature) return;
    wantedLights = { matrix, signature };
    void sendLights();
}

/** Whether the page let go of the board itself, which is no drop-out. */
let releasing = false;

/**
 * Let go of the connected board, as setup does before naming another: the
 * picker would otherwise answer from the open connection. Not a drop-out, so
 * the stage asks to connect rather than saying the board disconnected.
 */
export async function releaseMicroBit(): Promise<void> {
    if (board === undefined || get(status) !== 'connected') return;
    releasing = true;
    try {
        await (await board).disconnect();
        setStatus('disconnected');
    } catch {
        // Already gone.
    } finally {
        releasing = false;
    }
}

function setStatus(next: MicroBitStatus) {
    status.update((previous) => {
        if (next === 'connected') {
            declined.set(false);
            dropped.set(false);
            // A board that just connected shows whatever it was last asked to.
            shownLights = undefined;
            queueMicrotask(() => void sendLights());
        } else if (
            previous === 'connected' &&
            next === 'disconnected' &&
            !releasing
        )
            dropped.set(true);
        return next;
    });
}

function getBoard(): Promise<MicroBitBoard> {
    if (board === undefined) {
        board = factory(
            (event) => {
                for (const listener of listeners) listener(event);
            },
            (isConnected) =>
                setStatus(isConnected ? 'connected' : 'disconnected'),
            () => {
                if (get(status) === 'connecting') linking.set(true);
            },
        );
        if (typeof window !== 'undefined')
            window.addEventListener('pagehide', () => void disconnect(), {
                once: true,
            });
    }
    return board;
}

/** Load the connection library ahead of a click that will need it, since the picker must open while the click still counts as a user gesture. */
export function prepareMicroBit(): void {
    if (supported) void getBoard().catch(() => undefined);
}

/**
 * Ask the browser for a board. Must be called from a click: the browser only
 * shows its device picker in response to one. Setup passes the name of the
 * board it just installed, so the picker shows only that board; it is not
 * remembered, since a shared school computer would offer the next student
 * someone else's board.
 */
export async function connectMicroBit(
    name: string | null = null,
): Promise<MicroBitConnectResult> {
    asked.set(true);
    if (!supported) return 'unsupported';
    // A connection already open stays open; asking again would drop it.
    if (get(status) === 'connected') return 'connected';
    setStatus('connecting');
    try {
        const result = await (await getBoard()).connect(name);
        setStatus(result === 'connected' ? 'connected' : 'disconnected');
        if (result === 'cancelled') declined.set(true);
        return result;
    } catch {
        setStatus('disconnected');
        return 'failed';
    } finally {
        linking.set(false);
    }
}

async function disconnect() {
    if (board === undefined) return;
    try {
        await (await board).disconnect();
    } catch {
        // Leaving the page; nothing left to tell.
    }
}

/** Hear everything the board reports. Returns a function that stops listening. */
export function listenToMicroBit(
    listener: (event: MicroBitEvent) => void,
): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** For tests: stand in a fake board, and forget any real one. */
export function setMicroBitBoardFactory(
    next: MicroBitBoardFactory | undefined,
    isSupported = true,
): void {
    factory = next ?? defaultFactory;
    supported = next === undefined ? hasBluetooth() : isSupported;
    board = undefined;
    listeners.clear();
    asked.set(false);
    wantedLights = undefined;
    shownLights = undefined;
    sendingLights = false;
    declined.set(false);
    dropped.set(false);
    linking.set(false);
    status.set(supported ? 'disconnected' : 'unsupported');
}
