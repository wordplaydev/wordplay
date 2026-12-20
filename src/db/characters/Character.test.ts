import {
    characterToSVG,
    CharacterSize,
    getShapeAnchor,
    moveShape,
    type Character,
    type CharacterPath,
    type PathPoints,
} from '#db/characters/Character.ts';
import {
    canCurve,
    clampToGrid,
    getBrushCells,
    getLineCells,
    curvePathPoint,
    deletePathPoint,
    flipShape,
    getPathBounds,
    getShapeBounds,
    getShapesBounds,
    insertPathPoint,
    straightenPathPoint,
    transformPathPoints,
} from '#db/characters/paths.ts';
import type { CharacterShape } from '#db/characters/Character.ts';
import hasSameContent from '#db/characters/hasSameContent.ts';
import { must } from '#util/nullable.ts';
import { describe, expect, test } from 'vitest';

function path(points: PathPoints, closed = false): CharacterPath {
    return { type: 'path', points, closed };
}

/** A square with a curve bulging out of its right edge. */
function curvedSquare(): CharacterPath {
    return path(
        [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 10, y: 10, curve: { x: 20, y: 5 } },
            { x: 0, y: 10 },
        ],
        true,
    );
}

describe('clampToGrid', () => {
    test('snaps to whole units and stops at the canvas edge', () => {
        expect(clampToGrid({ x: 4.4, y: 4.6 })).toEqual({ x: 4, y: 5 });
        expect(clampToGrid({ x: -3, y: 99 })).toEqual({ x: 0, y: 32 });
    });
});

describe('canCurve', () => {
    const points: PathPoints = [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 4 },
    ];

    test('an open path has no segment arriving at its first point', () => {
        expect(canCurve(points, 0, false)).toBe(false);
        expect(canCurve(points, 1, false)).toBe(true);
    });

    test('a closed path wraps around, so even its first point has one', () => {
        expect(canCurve(points, 0, true)).toBe(true);
    });
});

describe('rendering', () => {
    test('a straight segment is a line and a curved one is a quadratic', () => {
        const svg = characterToSVG(character(curvedSquare()), 32);
        expect(svg).toContain('L 10 0');
        expect(svg).toContain('Q 20 5 10 10');
    });

    test("a closed path's final segment is bent by the first point's control point", () => {
        const svg = characterToSVG(
            character(
                path(
                    [
                        { x: 0, y: 0, curve: { x: 5, y: 9 } },
                        { x: 8, y: 0 },
                        { x: 8, y: 8 },
                    ],
                    true,
                ),
            ),
            32,
        );
        // The closing segment curves back into the first point before Z.
        expect(svg).toContain('Q 5 9 0 0 Z');
    });

    test('an open path never draws a closing segment', () => {
        const svg = characterToSVG(
            character(
                path([
                    { x: 0, y: 0, curve: { x: 5, y: 9 } },
                    { x: 8, y: 0 },
                ]),
            ),
            32,
        );
        expect(svg).not.toContain('Z');
        expect(svg).not.toContain('Q 5 9 0 0');
    });
});

/**
 * Every transform that reshapes a path has to carry control points along. Each of
 * these used to drop or deform them: fit rebuilt points as bare {x, y}, and flip and
 * move touched the points but not the curves bending between them.
 */
describe('transforms preserve curves', () => {
    test('translating moves a control point with its segment', () => {
        const shape = curvedSquare();
        moveShape(shape, 2, 3, 'translate');
        expect(shape.points[2]?.curve).toEqual({ x: 22, y: 8 });
    });

    test('repositioning moves a control point with its segment', () => {
        const shape = curvedSquare();
        // The fixture's third point is the curved one.
        const point = must(shape.points[2], 'the curved fixture point');
        const control = point.curve;
        expect(control).toBeDefined();
        if (control === undefined) return;
        // Snapshot the offset, since moveShape edits the control point in place.
        const offset = {
            x: control.x - point.x,
            y: control.y - point.y,
        };
        moveShape(shape, 20, 20, 'move');
        const moved = must(shape.points[2], 'the curved fixture point');
        const after = moved.curve;
        expect(after).toBeDefined();
        // The control point kept its offset from the point it bends toward.
        if (after)
            expect({
                x: after.x - moved.x,
                y: after.y - moved.y,
            }).toEqual(offset);
    });

    test('a transform that rebuilds points keeps their curves', () => {
        const shape = curvedSquare();
        const flipped = transformPathPoints(shape.points, ({ x, y }) => ({
            x: 10 - x,
            y,
        }));
        // Mirrored with the rest of the path, so the bulge flips too.
        expect(flipped[2]?.curve).toEqual({ x: -10, y: 5 });
    });

    test('a transform on a path with no curves adds no curve keys', () => {
        const flat = transformPathPoints(
            [
                { x: 1, y: 1 },
                { x: 2, y: 2 },
            ],
            ({ x, y }) => ({ x: x + 1, y }),
        );
        expect(flat.every((p) => !('curve' in p))).toBe(true);
    });
});

describe('getPathBounds', () => {
    test('measures the bulge, not just the points that define it', () => {
        // The points reach x = 10, but the curve swings out past them.
        expect(getPathBounds(curvedSquare()).right).toBeGreaterThan(10);
    });

    test('a straight path is bounded by its points', () => {
        expect(
            getPathBounds(
                path([
                    { x: 2, y: 3 },
                    { x: 9, y: 7 },
                ]),
            ),
        ).toEqual({ left: 2, top: 3, right: 9, bottom: 7 });
    });
});

describe('insertPathPoint', () => {
    const square: PathPoints = [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
        { x: 8, y: 8 },
        { x: 0, y: 8 },
    ];

    test('halves the segment that follows', () => {
        const result = insertPathPoint(square, 0, false);
        expect(result.index).toBe(1);
        expect(result.points[1]).toEqual({ x: 4, y: 0 });
    });

    test('the last point of an open path halves the segment before it instead', () => {
        const result = insertPathPoint(square, 3, false);
        // Every point can be subdivided, even the one with nothing after it.
        expect(result.points).toHaveLength(5);
        expect(result.points[result.index]).toEqual({ x: 4, y: 8 });
    });

    test('the last point of a closed path halves the segment that closes it', () => {
        const result = insertPathPoint(square, 3, true);
        expect(result.index).toBe(4);
        expect(result.points[4]).toEqual({ x: 0, y: 4 });
    });

    test('subdividing a curve keeps its shape rather than cutting across it', () => {
        const curved: PathPoints = [
            { x: 0, y: 0 },
            { x: 8, y: 0, curve: { x: 4, y: 8 } },
        ];
        const result = insertPathPoint(curved, 0, false);
        // De Casteljau at t=0.5: the new point sits on the curve, not on the
        // chord, and both halves get their own control points.
        expect(result.points[1]).toEqual({ x: 4, y: 4, curve: { x: 2, y: 4 } });
        expect(result.points[2]?.curve).toEqual({ x: 6, y: 4 });
    });
});

describe('deletePathPoint', () => {
    test('removes the point', () => {
        const result = deletePathPoint(
            [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
                { x: 2, y: 2 },
            ],
            1,
        );
        expect(result).toEqual([
            { x: 0, y: 0 },
            { x: 2, y: 2 },
        ]);
    });

    /**
     * A curve bends the segment *arriving* at its point, so a point promoted to
     * first by a deletion would bend a segment its control point was never drawn
     * for — the closing one on a closed path, and nothing at all on an open one.
     */
    test('a point promoted to first loses a curve drawn for another segment', () => {
        const result = deletePathPoint(
            [
                { x: 0, y: 0 },
                { x: 8, y: 0, curve: { x: 4, y: 6 } },
                { x: 8, y: 8 },
            ],
            0,
        );
        expect(result).toBeDefined();
        if (result)
            expect(
                'curve' in must(result[0], 'the first remaining point'),
            ).toBe(false);
    });

    test('a curve elsewhere in the path is left alone', () => {
        const result = deletePathPoint(
            [
                { x: 0, y: 0 },
                { x: 8, y: 0 },
                { x: 8, y: 8, curve: { x: 9, y: 4 } },
            ],
            1,
        );
        expect(result?.[1]?.curve).toEqual({ x: 9, y: 4 });
    });

    test('refuses rather than leaving a path too short to draw', () => {
        expect(
            deletePathPoint(
                [
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                ],
                0,
            ),
        ).toBeUndefined();
    });
});

describe('curving and straightening', () => {
    const points: PathPoints = [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
    ];

    test('a new curve sits at the midpoint, so nothing moves until it is dragged', () => {
        const curved = curvePathPoint(points, 1, false);
        expect(curved?.[1]?.curve).toEqual({ x: 4, y: 0 });
    });

    test('a segment that does not exist cannot be curved', () => {
        expect(curvePathPoint(points, 0, false)).toBeUndefined();
    });

    /**
     * Firestore's setDoc throws on a key present with an undefined value, so
     * straightening has to remove the key, not blank it.
     */
    test('straightening removes the key rather than blanking it', () => {
        const curved = curvePathPoint(points, 1, false);
        expect(curved).toBeDefined();
        if (curved === undefined) return;
        const straight = straightenPathPoint(curved, 1);
        expect('curve' in must(straight[1], 'the straightened point')).toBe(
            false,
        );
    });

    test('straightening an already straight segment leaves it alone', () => {
        expect(straightenPathPoint(points, 1)).toEqual(points);
    });
});

function character(shape: CharacterPath): Character {
    return {
        id: '3f7a1c9e-2b4d-4e8a-9c1f-6d5b0a2e7c31',
        owner: null,
        public: true,
        collaborators: [],
        updated: 0,
        name: 'someone/Thing',
        description: '',
        shapes: [shape],
    };
}

/**
 * Flipping mirrored each shape about its own center, which is a no-op for every
 * shape but a path — so the button did nothing at all to a rectangle, an ellipse,
 * or a pixel. Mirroring about the box the caller gives it is what makes those
 * move.
 */
describe('flipShape', () => {
    const box = { left: 0, top: 0, right: 10, bottom: 10 };

    test('a rectangle mirrors by its whole width, not by its corner', () => {
        const rect: CharacterShape = {
            type: 'rect',
            point: { x: 1, y: 4 },
            width: 3,
            height: 2,
        };
        flipShape(rect, box, 'horizontal');
        // Spanned 1..4, so it now spans 6..9.
        expect(rect.point.x).toBe(6);
        expect(rect.point.y).toBe(4);
    });

    test('a pixel moves, where flipping about its own center never could', () => {
        const pixel: CharacterShape = {
            type: 'pixel',
            point: { x: 2, y: 7 },
            fill: null,
        };
        flipShape(pixel, box, 'vertical');
        expect(pixel.point).toEqual({ x: 2, y: 3 });
    });

    test('a mirror reverses the direction a shape is turned', () => {
        const rect: CharacterShape = {
            type: 'rect',
            point: { x: 1, y: 1 },
            width: 2,
            height: 2,
            angle: 30,
        };
        flipShape(rect, box, 'horizontal');
        expect(rect.angle).toBe(-30);
    });

    test('a path mirrors with its curves, and stays inside the box', () => {
        const shape = curvedSquare();
        const bounds = getPathBounds(shape);
        flipShape(shape, bounds, 'horizontal');
        expect(getPathBounds(shape)).toEqual(bounds);
        expect(shape.points[2]?.curve).toBeDefined();
    });

    test('flipping twice returns a shape to where it started', () => {
        const shape = curvedSquare();
        const before = JSON.stringify(shape.points);
        const bounds = getPathBounds(shape);
        flipShape(shape, bounds, 'vertical');
        flipShape(shape, bounds, 'vertical');
        expect(JSON.stringify(shape.points)).toBe(before);
    });
});

describe('bounds across shape kinds', () => {
    test('a pixel occupies one grid position', () => {
        expect(
            getShapeBounds({
                type: 'pixel',
                point: { x: 3, y: 4 },
                fill: null,
            }),
        ).toEqual({ left: 3, top: 4, right: 3, bottom: 4 });
    });

    test('a group spans everything in it, curves included', () => {
        // The bulge reaches x = 15, halfway to the control point at x = 20 —
        // the box is where the curve goes, not where its handle sits.
        expect(
            getShapesBounds([
                { type: 'pixel', point: { x: 1, y: 1 }, fill: null },
                curvedSquare(),
            ]),
        ).toEqual({ left: 0, top: 0, right: 15, bottom: 10 });
    });

    test('nothing has no bounds, rather than an infinite box', () => {
        expect(getShapesBounds([])).toBeUndefined();
    });
});

describe('getBrushCells', () => {
    test('size 1 is exactly the cell under the cursor', () => {
        expect(getBrushCells({ x: 5, y: 7 }, 1)).toEqual([{ x: 5, y: 7 }]);
    });

    test('an odd size centers on the cursor', () => {
        const cells = getBrushCells({ x: 5, y: 5 }, 3);
        expect(cells).toHaveLength(9);
        expect(cells[0]).toEqual({ x: 4, y: 4 });
        expect(cells[8]).toEqual({ x: 6, y: 6 });
    });

    test('an even size biases toward the origin, since there is no center cell', () => {
        const cells = getBrushCells({ x: 5, y: 5 }, 2);
        expect(cells).toEqual([
            { x: 5, y: 5 },
            { x: 6, y: 5 },
            { x: 5, y: 6 },
            { x: 6, y: 6 },
        ]);
    });

    test('cells off the canvas are dropped, not clamped onto the edge', () => {
        // Clamping would pile three cells onto (0,0) and paint a corner darker
        // than the stroke that made it.
        const cells = getBrushCells({ x: 0, y: 0 }, 3);
        expect(cells).toEqual([
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 0, y: 1 },
            { x: 1, y: 1 },
        ]);
        expect(new Set(cells.map((c) => `${c.x},${c.y}`)).size).toBe(
            cells.length,
        );
    });

    test('every cell is on the canvas at any size and position', () => {
        for (const size of [1, 2, 4, 8])
            for (const at of [0, 1, 15, 30, 31])
                for (const cell of getBrushCells({ x: at, y: at }, size)) {
                    expect(cell.x).toBeGreaterThanOrEqual(0);
                    expect(cell.x).toBeLessThan(CharacterSize);
                    expect(cell.y).toBeGreaterThanOrEqual(0);
                    expect(cell.y).toBeLessThan(CharacterSize);
                }
    });
});

describe('getLineCells', () => {
    test('adjacent cells have no gap to fill', () => {
        expect(getLineCells({ x: 3, y: 3 }, { x: 4, y: 3 })).toEqual([]);
        expect(getLineCells({ x: 3, y: 3 }, { x: 3, y: 3 })).toEqual([]);
    });

    test('a vertical jump fills the cells between, excluding the endpoints', () => {
        expect(getLineCells({ x: 2, y: 1 }, { x: 2, y: 5 })).toEqual([
            { x: 2, y: 2 },
            { x: 2, y: 3 },
            { x: 2, y: 4 },
        ]);
    });

    test('it fills in either direction', () => {
        expect(getLineCells({ x: 2, y: 5 }, { x: 2, y: 1 })).toEqual([
            { x: 2, y: 2 },
            { x: 2, y: 3 },
            { x: 2, y: 4 },
        ]);
    });

    test('a diagonal jump follows the line', () => {
        expect(getLineCells({ x: 0, y: 0 }, { x: 4, y: 4 })).toEqual([
            { x: 1, y: 1 },
            { x: 2, y: 2 },
            { x: 3, y: 3 },
        ]);
    });

    test('a fast drag leaves no gap in the stroke', () => {
        // The point of the function: every consecutive pair of cells along the
        // filled stroke touches, so the stroke reads as a line, not dots.
        const start = { x: 1, y: 2 };
        const end = { x: 12, y: 9 };
        const stroke = [start, ...getLineCells(start, end), end];
        // `start` is the list's own first element, so this walks the same pairs.
        let previous = start;
        for (const cell of stroke.slice(1)) {
            expect(
                Math.max(
                    Math.abs(cell.x - previous.x),
                    Math.abs(cell.y - previous.y),
                ),
            ).toBeLessThanOrEqual(1);
            previous = cell;
        }
    });
});

describe('getShapeAnchor', () => {
    const pixel: CharacterShape = {
        type: 'pixel',
        point: { x: 3, y: 4 },
        fill: null,
    };
    const rect: CharacterShape = {
        type: 'rect',
        point: { x: 5, y: 6 },
        width: 2,
        height: 2,
    };
    const glyph: CharacterShape = {
        type: 'glyph',
        character: 'A',
        face: 'Noto Sans',
        point: { x: 7, y: 8 },
        width: 4,
        height: 4,
        d: 'M 0 0 L 1 1 Z',
    };

    test.each([
        ['pixel', pixel, { x: 3, y: 4 }],
        ['rect', rect, { x: 5, y: 6 }],
        ['glyph', glyph, { x: 7, y: 8 }],
    ])('a %s is anchored by its own point', (_kind, shape, expected) => {
        expect(getShapeAnchor(shape)).toEqual(expected);
    });

    test('a path is anchored by its center', () => {
        expect(
            getShapeAnchor(
                path([
                    { x: 0, y: 0 },
                    { x: 4, y: 0 },
                    { x: 4, y: 4 },
                    { x: 0, y: 4 },
                ]),
            ),
        ).toEqual({ x: 2, y: 2 });
    });

    test('a mixed selection drags as one, keeping relative positions', () => {
        // The bug this exists for: offsets were built by pushing per shape kind,
        // so a kind with no case (glyphs) contributed nothing — it wouldn't drag
        // at all, and every shape after it in the selection read someone else's
        // offset and jumped. The invariant is that one drag translates every
        // selected shape by the same delta.
        const selection: CharacterShape[] = [
            rect,
            glyph,
            pixel,
            path([
                { x: 0, y: 0 },
                { x: 2, y: 2 },
            ]),
        ];
        const before = selection.map((shape) => ({
            shape,
            anchor: getShapeAnchor(shape),
        }));

        // Press at (10, 10), then drag to (14, 17), exactly as the editor does.
        const offsets = selection.map((shape) => {
            const anchor = getShapeAnchor(shape);
            return { shape, offset: { x: 10 - anchor.x, y: 10 - anchor.y } };
        });
        expect(offsets).toHaveLength(selection.length);
        for (const { shape, offset } of offsets)
            moveShape(shape, 14 - offset.x, 17 - offset.y, 'move');

        for (const { shape, anchor } of before)
            expect(getShapeAnchor(shape)).toEqual({
                x: anchor.x + 4,
                y: anchor.y + 7,
            });
    });
});

describe('hasSameContent', () => {
    const character: Character = {
        id: 'a',
        owner: 'user',
        public: true,
        collaborators: [],
        updated: 1,
        name: 'user/A',
        description: '',
        shapes: [],
    };

    test('ignores when it was saved, key order, and an absent gallery', () => {
        const { name, ...rest } = character;
        expect(
            hasSameContent(character, {
                name,
                ...rest,
                updated: 2,
                gallery: null,
            }),
        ).toBe(true);
    });

    test.each([
        { name: '' },
        { gallery: 'g' },
        { collaborators: ['other'] },
        { shapes: [curvedSquare()] },
    ])('notices %o', (change) => {
        expect(hasSameContent(character, { ...character, ...change })).toBe(
            false,
        );
    });
});
