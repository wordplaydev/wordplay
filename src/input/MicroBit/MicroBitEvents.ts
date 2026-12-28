/**
 * What a micro:bit reports, in the shape Wordplay's streams record and replay.
 * Every value here is plain data, so a recorded input can be replayed with no
 * board connected. Imports nothing at runtime, so streams can depend on it
 * without pulling in the connection library.
 */

/** The board's three buttons. These are matched in code, so they are never translated, like Key's key names. */
export const MicroBitButtons = ['A', 'B', 'logo'] as const;
export type MicroBitButtonName = (typeof MicroBitButtons)[number];

/** The gestures the board recognizes, by the micro:bit message bus's gesture code. Matched in code, so never translated. */
export const MicroBitGestures = {
    1: 'tilt up',
    2: 'tilt down',
    3: 'tilt left',
    4: 'tilt right',
    5: 'face up',
    6: 'face down',
    7: 'freefall',
    8: '3g',
    9: '6g',
    10: '8g',
    11: 'shake',
    12: '2g',
} as const;
export type MicroBitGestureName =
    (typeof MicroBitGestures)[keyof typeof MicroBitGestures];

/** Gestures that are events rather than how the board is lying: each one is news, even twice in a row. */
export function isMomentaryGesture(gesture: MicroBitGestureName): boolean {
    return !(
        gesture === 'tilt up' ||
        gesture === 'tilt down' ||
        gesture === 'tilt left' ||
        gesture === 'tilt right' ||
        gesture === 'face up' ||
        gesture === 'face down'
    );
}

/** The gesture a resting board reports, and so every gesture stream's first value. */
export const DefaultGesture: MicroBitGestureName = 'face up';

/** The gesture a code names, or undefined for 0 ("no gesture") and codes the board doesn't define.
 * Ignoring 0 is what stops a board lying still from flapping between "face up" and nothing,
 * which it does several times a second at fast accelerometer rates (#1515). */
export function getGestureName(code: number): MicroBitGestureName | undefined {
    for (const [key, name] of Object.entries(MicroBitGestures))
        if (Number(key) === code) return name;
    return undefined;
}

/** Acceleration in gravities: about 1 straight down when the board lies flat. */
export type MicroBitAcceleration = { x: number; y: number; z: number };

/** A board lying flat, face up. */
export const RestingAcceleration: MicroBitAcceleration = { x: 0, y: 0, z: -1 };

/** The board reports milli-g as whole numbers. */
export function toGravities(raw: MicroBitAcceleration): MicroBitAcceleration {
    return { x: raw.x / 1000, y: raw.y / 1000, z: raw.z / 1000 };
}

export type MicroBitButtonEvent = {
    button: MicroBitButtonName;
    down: boolean;
};

export type MicroBitEvent =
    | { kind: 'button'; event: MicroBitButtonEvent }
    | { kind: 'acceleration'; acceleration: MicroBitAcceleration }
    | { kind: 'gesture'; gesture: MicroBitGestureName };

/** How much each new reading moves the smoothed tilt: at fifty readings a second,
 *  about a 90ms time constant, enough to hide the accelerometer's jitter without
 *  making a tilt feel late. */
export const TiltSmoothing = 0.2;

/** How far some axis must move, in gravities, before the stream reports a new tilt,
 *  so a board lying still stops changing and its program stops reevaluating. */
export const TiltSettle = 0.02;

/** An exponential moving average of the board's readings, starting at the first. */
export function smoothTilt(
    previous: MicroBitAcceleration | undefined,
    reading: MicroBitAcceleration,
): MicroBitAcceleration {
    if (previous === undefined) return reading;
    const blend = (from: number, to: number) =>
        from + TiltSmoothing * (to - from);
    return {
        x: blend(previous.x, reading.x),
        y: blend(previous.y, reading.y),
        z: blend(previous.z, reading.z),
    };
}

/** The smoothed tilt rounded to hundredths, or undefined if no axis has moved
 *  far enough from what was last reported to be worth reporting. */
export function settledTilt(
    reported: MicroBitAcceleration | undefined,
    smoothed: MicroBitAcceleration,
): MicroBitAcceleration | undefined {
    if (
        reported !== undefined &&
        Math.abs(smoothed.x - reported.x) < TiltSettle &&
        Math.abs(smoothed.y - reported.y) < TiltSettle &&
        Math.abs(smoothed.z - reported.z) < TiltSettle
    )
        return undefined;
    const hundredths = (n: number) => Math.round(n * 100) / 100;
    return {
        x: hundredths(smoothed.x),
        y: hundredths(smoothed.y),
        z: hundredths(smoothed.z),
    };
}

/** The letters the board's firmware spells its name from, least significant last. */
const NameCodebook = [
    ['z', 'v', 'g', 'p', 't'],
    ['u', 'o', 'i', 'e', 'a'],
    ['z', 'v', 'g', 'p', 't'],
    ['u', 'o', 'i', 'e', 'a'],
    ['z', 'v', 'g', 'p', 't'],
] as const;

/**
 * The five-letter name a board advertises over Bluetooth (`zotup`), derived from
 * the serial number USB reports, as the firmware's microbit_friendly_name does.
 */
export function getMicroBitName(serial: number): string {
    // Held unsigned, as the firmware holds it.
    let n = serial >>> 0;
    let place = 1;
    let next = 5;
    const letters: string[] = [];
    for (const row of NameCodebook) {
        const digit = Math.trunc((n % next) / place);
        n -= digit;
        place = next;
        next *= 5;
        letters.unshift(row[digit] ?? '');
    }
    return letters.join('');
}
