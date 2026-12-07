import Fonts from '#basis/faces/Fonts.ts';
import type { WritingLayout } from '#locale/Scripts.ts';

let canvas: HTMLCanvasElement | null = null;
let context: CanvasRenderingContext2D | null = null;
/** The font last assigned, since the context reports a normalized form. */
let assignedFont: string | undefined = undefined;

/**
 * Remembers what was measured, oldest forgotten first once full. Text on stage
 * is laid out every frame, and almost all of it is the same text in the same
 * font as the frame before.
 */
export class MeasureCache<Value> {
    readonly limit: number;
    private readonly values = new Map<string, Value>();

    constructor(limit: number) {
        this.limit = limit;
    }

    get size() {
        return this.values.size;
    }

    get(key: string, measure: () => Value): Value {
        const known = this.values.get(key);
        if (known !== undefined) return known;
        const value = measure();
        if (this.values.size >= this.limit) {
            const oldest = this.values.keys().next();
            if (!oldest.done) this.values.delete(oldest.value);
        }
        this.values.set(key, value);
        return value;
    }

    clear() {
        this.values.clear();
    }
}

/** A measurement taken before its face arrived is wrong once it does, so
 *  every font load forgets everything. Keyed to the generation Fonts bumps
 *  first thing on a load, rather than a listener of our own, so a re-measure
 *  the load triggers can never run before the cache is cleared. */
const measured = new MeasureCache<TextMetrics>(4000);
let measuredGeneration = 0;

function getRenderingContext() {
    // Make it if we don't have it.
    if (context === null) {
        canvas = document.createElement('canvas');
        canvas.id = 'measurer';
        canvas.style.position = 'fixed';
        canvas.style.top = '0';
        canvas.style.left = '0';
        canvas.style.display = 'none';
        document.body.appendChild(canvas);
        context = canvas.getContext('2d');
    }
    return context;
}

// Note that this assumes a font is loaded; a load clears the cache, and it's up
// to callers to re-measure when one arrives.
export default function getTextMetrics(
    text: string,
    cssFont: string,
    layout: WritingLayout,
): TextMetrics | undefined {
    const context = getRenderingContext();
    if (context === null || canvas === null) return undefined;
    // Only assign when it changes: a vertical phrase followed by its always
    // horizontal speech bubble otherwise alternates this property once per
    // segment, and a style write per measurement is the shape of the recalc
    // regression that animation already had once.
    if (canvas.style.writingMode !== layout) canvas.style.writingMode = layout;
    const generation = Fonts.getLoadGeneration();
    if (generation !== measuredGeneration) {
        measured.clear();
        measuredGeneration = generation;
    }
    const key = `${layout}\u0000${cssFont}\u0000${text}`;
    return measured.get(key, () => {
        // Assigning a font parses it, and a stage's font lists two hundred
        // families, so only assign one that differs.
        if (assignedFont !== cssFont) {
            context.font = cssFont;
            assignedFont = cssFont;
        }
        return context.measureText(text);
    });
}
