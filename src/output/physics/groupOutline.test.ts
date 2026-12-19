import type * as RAPIER from '@dimforge/rapier2d-compat';
import earcut from 'earcut';
import { beforeAll, expect, test } from 'vitest';
import { DB } from '#db/Database.ts';
import Project from '#db/projects/Project.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import Evaluator from '#runtime/Evaluator.ts';
import Group from '#output/Output/Group.ts';
import { PX_PER_METER } from '#output/Output/outputToCSS.ts';
import { DefaultSize, toStage } from '#output/Output/Stage.ts';
import Locales from '#locale/Locales.ts';
import concretize from '#locale/concretize.ts';
import { FIXED_STEP_MS } from '#output/physics/Physics.ts';
import {
    outlineMesh,
    type OutlineLoops,
} from '#output/physics/glyphOutline.ts';
import {
    groupColliderDesc,
    groupOutline,
    type GroupPart,
} from '#output/physics/groupOutline.ts';
import RenderContext from '#output/RenderContext.ts';
import { must } from '#util/nullable.ts';
import { getRapier, loadRapier, onRapierLoaded } from './rapierLoader';

/**
 * A group that asks to collide by its outline collides by what it holds, at
 * the places its arrangement gives them, rather than by the box around it.
 */

beforeAll(async () => {
    loadRapier();
    await new Promise<void>((resolve) => onRapierLoaded(resolve));
});

/** A box part, in meters from the group's bottom-left. */
function box(left: number, bottom: number, width: number, height: number) {
    return { left, bottom, width, height, outline: undefined };
}

/** A fixed body colliding by the given parts, in a group box of the given
 *  size, centered at the origin. Engine y grows downward. */
function groupWorld(parts: GroupPart[], width: number, height: number) {
    const rapier = getRapier();
    const world = new rapier.World({ x: 0, y: 2000 });
    world.lengthUnit = PX_PER_METER;
    world.timestep = FIXED_STEP_MS / 1000;
    const desc = groupColliderDesc(rapier, parts, width, height);
    if (desc === undefined) throw new Error('expected a collider');
    world.createCollider(
        desc.setFriction(0.5),
        world.createRigidBody(rapier.RigidBodyDesc.fixed()),
    );
    return { rapier, world };
}

/** Drop a ball from the given position and let it settle. */
function settle(
    rapier: typeof RAPIER,
    world: RAPIER.World,
    x: number,
    y: number,
    radius: number,
) {
    const body = world.createRigidBody(
        rapier.RigidBodyDesc.dynamic().setTranslation(x, y),
    );
    world.createCollider(rapier.ColliderDesc.ball(radius), body);
    for (let step = 0; step < 600; step++) world.step();
    return body.translation();
}

test('a ball falls between two things a group holds, where its box would catch it', () => {
    // Two 1m pillars, 4m apart, in a 6m-wide, 1m-tall group.
    const { rapier, world } = groupWorld(
        [box(0, 0, 1, 1), box(5, 0, 1, 1)],
        6,
        1,
    );
    // Dropped above the middle of the gap, from above the group's top.
    const end = settle(rapier, world, 0, -2 * PX_PER_METER, 0.3 * PX_PER_METER);
    // It falls through the gap and keeps falling: nothing is under it.
    expect(end.y).toBeGreaterThan(5 * PX_PER_METER);
    world.free();
});

test('a glyph a group holds keeps its own shape, offset to where it was placed', () => {
    // A U, 1em at 2m, sitting on the right half of a 4m-wide group.
    const bowl: OutlineLoops = [
        [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
            { x: 0.75, y: 1 },
            { x: 0.75, y: 0.25 },
            { x: 0.25, y: 0.25 },
            { x: 0.25, y: 1 },
            { x: 0, y: 1 },
        ],
    ];
    const mesh = must(
        outlineMesh([{ loops: bowl, emoji: false }], earcut),
        'a mesh',
    );
    const { rapier, world } = groupWorld(
        [
            {
                left: 2,
                bottom: 0,
                width: 2,
                height: 2,
                outline: { key: 'U', mesh, size: 2, baseline: 2 },
            },
        ],
        4,
        2,
    );
    // The bowl's center is 1m right of the group's center. A small ball dropped
    // there comes to rest on the bowl's floor, below the rim, rather than on a
    // box top or through empty space.
    const end = settle(
        rapier,
        world,
        1 * PX_PER_METER,
        -3 * PX_PER_METER,
        0.2 * PX_PER_METER,
    );
    // The floor's top is 0.5m above the bottom, 0.5m below center: in engine
    // y, 0.5m down, and the ball rests one radius above it.
    expect(end.y / PX_PER_METER).toBeCloseTo(0.5 - 0.2, 1);
    expect(end.x / PX_PER_METER).toBeCloseTo(1, 1);
    world.free();
});

/** The first group on the stage a program makes, with a context to lay it
 *  out in. */
function groupFrom(code: string) {
    const project = Project.make(
        null,
        'test',
        new Source('test', code),
        [],
        DefaultLocale,
    );
    const evaluator = new Evaluator(project, DB, [DefaultLocale]);
    const value = evaluator.getInitialValue();
    if (value === undefined) throw new Error('no value');
    const stage = must(toStage(evaluator, value), 'a stage');
    const group = stage.content.find((output) => output instanceof Group);
    if (!(group instanceof Group)) throw new Error('expected a group');
    const context = new RenderContext(
        DefaultLocale.ui.font.app,
        DefaultSize,
        new Locales(concretize, [DefaultLocale], DefaultLocale),
        new Set(),
        1,
        'horizontal-tb',
    );
    const matter = must(group.matter, 'matter');
    return { group, context, matter };
}

/** Three squares in a formation, the last inside a nested group. Shapes
 *  rather than phrases, because a phrase can only be measured with a DOM. */
function formation(rotation: string, gap = 3) {
    const square = `Shape(Rectangle(0m 1m 1m 0m) rotation: ${rotation})`;
    return `Stage([Group(Formation(ƒ(i _) Place((i - 1) × ${gap}m 0m) 'line') [
        ${square}
        ${square}
        Group(Row() [${square}])
    ] matter: Matter(outline: ⊤))])`;
}

test('a group outline has one part per thing it holds, at the places its arrangement gave, nested groups flattened', () => {
    const { group, context, matter } = groupFrom(formation('0°'));
    const { parts } = groupOutline(group, context, matter);
    expect(parts).toHaveLength(3);
    expect(parts.map((part) => Math.round(part.left))).toEqual([0, 3, 6]);
});

test('only layout shapes a group outline, so turning what it holds does not rebuild it', () => {
    const still = groupFrom(formation('0°'));
    const turned = groupFrom(formation('45°'));
    const moved = groupFrom(formation('0°', 4));
    const key = (fixture: ReturnType<typeof groupFrom>) =>
        groupOutline(fixture.group, fixture.context, fixture.matter).key;
    expect(key(turned)).toBe(key(still));
    expect(key(moved)).not.toBe(key(still));
});
