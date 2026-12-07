import type * as RAPIER from '@dimforge/rapier2d-compat';
import Group from '#output/Output/Group.ts';
import { PX_PER_METER } from '#output/Output/outputToCSS.ts';
import Phrase from '#output/Output/Phrase.ts';
import { compoundOf, glyphShapes } from '#output/physics/glyphOutline.ts';
import type Matter from '#output/physics/Matter.ts';
import {
    glyphOutlineFor,
    glyphOutlineRequest,
    inkBoxFor,
    type GlyphOutline,
    type OutlineRequest,
} from '#output/physics/phraseOutline.ts';
import type RenderContext from '#output/RenderContext.ts';

/**
 * One thing a group holds, as it collides: a box, or a phrase's letters. In
 * meters, with its bottom-left corner measured from the bottom-left of the
 * group's layout box.
 */
export type GroupPart = {
    left: number;
    bottom: number;
    width: number;
    height: number;
    /** The phrase's letters, when it can be traced and its trace has arrived. */
    outline: GlyphOutline | undefined;
};

/** What a group that asked to collide by its outline collides by. */
export type GroupOutline = {
    parts: GroupPart[];
    /** Traces still on their way, which the simulation may wait for. */
    pending: OutlineRequest[];
    /** Identifies the parts, so a body built from others can be rebuilt. */
    key: string;
};

/**
 * The parts of everything a group holds, at the places its arrangement gives
 * them, with nested groups flattened into their parent. Only layout shapes the
 * parts, not each child's pose: a child's rotation and scale are usually
 * animated, and following them would rebuild the whole collider every frame.
 */
export function groupOutline(
    group: Group,
    context: RenderContext,
    matter: Matter,
): GroupOutline {
    const parts: GroupPart[] = [];
    const pending: OutlineRequest[] = [];
    collect(group, context, matter, 0, 0, parts, pending);
    return {
        parts,
        pending,
        key: parts
            .map(
                (part) =>
                    `${round(part.left)},${round(part.bottom)},${round(part.width)},${round(part.height)},${part.outline?.key ?? ''}`,
            )
            .join('|'),
    };
}

/** Millimeters are finer than anything on stage, and stop float noise from
 *  reading as a new layout. */
function round(meters: number) {
    return Math.round(meters * 1000);
}

function collect(
    group: Group,
    context: RenderContext,
    matter: Matter,
    left: number,
    bottom: number,
    parts: GroupPart[],
    pending: OutlineRequest[],
) {
    const layout = group.getLayout(context);
    for (const [child, place] of layout.places) {
        const x = left + place.x - layout.left;
        const y = bottom + place.y - layout.bottom;
        if (child instanceof Group) {
            collect(child, context, matter, x, y, parts, pending);
            continue;
        }
        const { width, height } = child.getLayout(context);
        if (width <= 0 || height <= 0) continue;
        if (child instanceof Phrase) {
            // A phrase in an outlined group asks for its letters, by the same
            // rules as a phrase on its own, with the group's matter asking.
            const request = glyphOutlineRequest(child, context, matter);
            const outline = glyphOutlineFor(context, request);
            if (outline !== undefined) {
                parts.push({ left: x, bottom: y, width, height, outline });
                continue;
            }
            if (request !== undefined) pending.push(request);
            // Until then, or when it can't be traced, it bumps by its ink.
            const ink = inkBoxFor(child, context);
            if (ink !== undefined) {
                parts.push({
                    left: x,
                    bottom: y + height / 2 - ink.offset - ink.height / 2,
                    width,
                    height: ink.height,
                    outline: undefined,
                });
                continue;
            }
        }
        parts.push({ left: x, bottom: y, width, height, outline: undefined });
    }
}

/**
 * One collider of a group's parts, in the collider's local frame: engine
 * pixels, y-down, centered on the group's box of the given size in meters.
 * Undefined when there is nothing to collide by, so the group keeps its box.
 */
export function groupColliderDesc(
    rapier: typeof RAPIER,
    parts: GroupPart[],
    width: number,
    height: number,
): RAPIER.ColliderDesc | undefined {
    const shapes: RAPIER.Shape[] = [];
    for (const part of parts) {
        // The part's center, relative to the group's center, y flipped.
        const dx = (part.left + part.width / 2 - width / 2) * PX_PER_METER;
        const dy = -(part.bottom + part.height / 2 - height / 2) * PX_PER_METER;
        const glyph =
            part.outline === undefined
                ? []
                : glyphShapes(
                      rapier,
                      part.outline.mesh,
                      part.outline.size,
                      part.width,
                      part.height,
                      part.outline.baseline,
                      dx,
                      dy,
                  );
        if (glyph.length > 0) {
            shapes.push(...glyph);
            continue;
        }
        const halfWidth = (part.width / 2) * PX_PER_METER;
        const halfHeight = (part.height / 2) * PX_PER_METER;
        // A box as a polygon rather than a cuboid, so that its offset is in
        // its vertices like a glyph's and the compound needs no positions.
        shapes.push(
            new rapier.ConvexPolygon(
                new Float32Array([
                    dx - halfWidth,
                    dy - halfHeight,
                    dx + halfWidth,
                    dy - halfHeight,
                    dx + halfWidth,
                    dy + halfHeight,
                    dx - halfWidth,
                    dy + halfHeight,
                ]),
                false,
            ),
        );
    }
    return compoundOf(rapier, shapes);
}
