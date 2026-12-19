import Fonts from '#basis/faces/Fonts.ts';
import { layoutToCSS } from '#locale/Scripts.ts';
import type Output from '#output/Output/Output.ts';
import { PX_PER_METER } from '#output/Output/outputToCSS.ts';
import Phrase from '#output/Output/Phrase.ts';
import { splitCharacterRefs } from '#output/Output/splitCharacterRefs.ts';
import {
    getGlyphOutline,
    isGlyphOutlinePending,
    outlineKey,
    type OutlineMesh,
} from '#output/physics/glyphOutline.ts';
import type Matter from '#output/physics/Matter.ts';
import type RenderContext from '#output/RenderContext.ts';
import TextValue from '#values/TextValue.ts';

/*
 * What a phrase asks to collide by: the outline of its letters when it asked
 * for one, and otherwise the box its ink occupies. Shared by a phrase's own
 * body and by a group that collides by the outlines of what it holds.
 */

/** What a body needs in order to collide by its glyph outline. */
export type GlyphOutline = {
    key: string;
    mesh: OutlineMesh;
    /** The phrase's em size, in meters: what the outline's em units scale by. */
    size: number;
    /** Distance from the top of the bounding box down to the baseline as
     *  PhraseView paints it, in meters, which is what places the outline
     *  inside the box. Not the font's ascent: the box is only as tall as the
     *  ink, so its negative half-leading raises the baseline above that. */
    baseline: number;
};

/** Plain text measures with no weight or slant of its own (see Phrase's
 *  getMetrics), so the outline that matches the measured box is the upright
 *  regular one. */
const PlainWeight = 400;

/**
 * The glyph outline this output should collide with, or undefined when it
 * shouldn't have one: it isn't a phrase, it didn't ask, it can't be traced, or
 * the trace hasn't arrived yet. Physics treats all four the same way — keep the
 * bounding box — so they share an answer.
 */
export function glyphOutlineFor(
    context: RenderContext,
    request: OutlineRequest | undefined,
): GlyphOutline | undefined {
    if (request === undefined) return undefined;
    const { phrase, text, face, key } = request;
    const mesh = getGlyphOutline(text, face, PlainWeight, false);
    if (mesh === undefined) return undefined;

    const { height } = phrase.getLayout(context);
    const aboveBottom = phrase.getBaselineOffset(context);
    if (aboveBottom === undefined) return undefined;

    return {
        key,
        mesh,
        size: phrase.size ?? context.size,
        baseline: height - aboveBottom,
    };
}

/** Whether an outline, or the face it is measured in, is still downloading. */
export function isOutlineArriving(request: OutlineRequest): boolean {
    return (
        isGlyphOutlinePending(request.key) || Fonts.isFaceLoading(request.face)
    );
}

/** What an output asked to collide by: its phrase, text, face, and the key
 *  its outline is cached under. */
export type OutlineRequest = {
    phrase: Phrase;
    text: string;
    face: string;
    key: string;
};

/** The outline this output asked to collide by, or undefined when it didn't
 *  ask or can't be traced. */
export function glyphOutlineRequest(
    phrase: Output,
    context: RenderContext,
    matter: Matter | undefined,
): OutlineRequest | undefined {
    if (
        matter?.outline !== true ||
        !(phrase instanceof Phrase) ||
        // A wrapped phrase is several lines, and one shaped run is only the
        // first of them.
        phrase.wrap !== undefined ||
        // Vertical text advances down a column, which the shaper doesn't do.
        (phrase.direction ? layoutToCSS(phrase.direction) : context.layout) !==
            'horizontal-tb'
    )
        return undefined;

    const text = phrase.getLocalizedTextOrDoc();
    // Formatted text carries bold and italic runs that one upright regular
    // trace would misrepresent, and a custom character reference is a drawing
    // rather than a glyph. Both measure differently than they would trace.
    if (!(text instanceof TextValue)) return undefined;
    if (
        splitCharacterRefs(text.text).some(
            (chunk) => chunk.kind === 'character',
        )
    )
        return undefined;

    const face = phrase.face ?? context.face;
    return {
        phrase,
        text: text.text,
        face,
        key: outlineKey(text.text, face, PlainWeight, false),
    };
}

/** Where a phrase's ink sits in its box, in meters: how tall it is, and how far
 *  its center lies below the box's center. */
export type InkBox = { height: number; offset: number };

/**
 * The box a phrase's ink occupies, when that differs from its layout box.
 *
 * The layout box is as tall as the tallest single word, but PhraseView paints
 * the text by font metrics inside it, so the ink hangs below it by up to a
 * tenth of an em, and a phrase whose words split the ascender and descender
 * between them has ink taller than the box. Colliding with the ink is what
 * stops text sinking into what it rests on. Only one upright line is measured
 * this way; a wrapped or vertical phrase keeps its layout box.
 */
export function inkBoxFor(
    phrase: Output,
    context: RenderContext,
): InkBox | undefined {
    if (!(phrase instanceof Phrase) || phrase.wrap !== undefined)
        return undefined;
    const aboveBottom = phrase.getBaselineOffset(context);
    if (aboveBottom === undefined) return undefined;
    const { height, inkAscent, inkDescent } = phrase.getMetrics(context);
    const inkHeight = (inkAscent + inkDescent) / PX_PER_METER;
    if (inkHeight <= 0) return undefined;
    const boxHeight = height / PX_PER_METER;
    const baselineFromTop = boxHeight - aboveBottom;
    return {
        height: inkHeight,
        offset:
            baselineFromTop +
            (inkDescent - inkAscent) / 2 / PX_PER_METER -
            boxHeight / 2,
    };
}

/** Identifies an ink box, so sync can tell when a body was built around a
 *  different one — fonts arriving change the ink without always changing the
 *  box. */
export function inkKey(ink: InkBox | undefined) {
    return ink === undefined ? undefined : `${ink.height}:${ink.offset}`;
}
