import { getBind } from '#locale/getBind.ts';
import { TYPE_SYMBOL } from '#parser/Symbols.ts';
import BoolValue from '#values/BoolValue.ts';
import ListValue from '#values/ListValue.ts';
import StructureValue from '#values/StructureValue.ts';
import type Value from '#values/Value.ts';
import Decimal from 'decimal.js';
import toStructure from '#basis/toStructure.ts';
import type { SupportedFace } from '#basis/faces/Fonts.ts';
import type Project from '#db/projects/Project.ts';
import type Locales from '#locale/Locales.ts';
import Color from '#output/Color/Color.ts';
import Output, { DefaultStyle } from '#output/Output/Output.ts';
import Place from '#output/Place/Place.ts';
import { DefinitePose } from '#output/animation/Pose.ts';
import type RenderContext from '#output/RenderContext.ts';
import type { NameGenerator } from '#output/Output/Stage.ts';
import { getOutputInput } from '#output/Output/Valued.ts';

/** The board's display is five rows of five lights. */
export const MicroBitLightsSize = 5;

/** Five rows of five lights, each on or off. */
export type MicroBitLightMatrix = boolean[][];

export function createMicroBitLightsType(locales: Locales) {
    return toStructure(`
    ${getBind(locales, (locale) => locale.output.MicroBitLights, TYPE_SYMBOL)}(
        ${getBind(locales, (locale) => locale.output.MicroBitLights.rows)}•[[?]]
    )`);
}

/**
 * The rows a program gave, as exactly five rows of five lights: anything past
 * the fifth row or column is dropped and anything missing is off, so a
 * half-finished pattern still shows what it has.
 */
export function toLightMatrix(rows: Value | undefined): MicroBitLightMatrix {
    const given = rows instanceof ListValue ? rows.values : [];
    return Array.from({ length: MicroBitLightsSize }, (_, row) => {
        const lights = given[row];
        const values = lights instanceof ListValue ? lights.values : [];
        return Array.from({ length: MicroBitLightsSize }, (_, column) => {
            const light = values[column];
            return light instanceof BoolValue && light.bool;
        });
    });
}

/** How many of the lights are on. */
export function countLit(matrix: MicroBitLightMatrix): number {
    return matrix.flat().filter((on) => on).length;
}

/** Which lights are on in each row, by column number, so a screen reader can
 *  hear the picture rather than only how much of it is lit: "2 4, 2 4, –, 1 5, 2 3 4". */
export function describeRows(matrix: MicroBitLightMatrix): string {
    return matrix
        .map((row) => {
            const lit = row.flatMap((on, column) => (on ? [column + 1] : []));
            return lit.length === 0 ? '–' : lit.join(' ');
        })
        .join(', ');
}

/**
 * The micro:bit's 5×5 display. Like `Say` and `Music` it takes no place on
 * stage: the stage shows it as a fixed panel mirroring the board, and the
 * board shows it when one is connected.
 */
export default class MicroBitLights extends Output {
    readonly matrix: MicroBitLightMatrix;

    constructor(value: Value, matrix: MicroBitLightMatrix, name: string) {
        super(
            value,
            undefined,
            undefined,
            undefined,
            name,
            undefined,
            false,
            undefined,
            new DefinitePose(
                value,
                new Color(
                    value,
                    new Decimal(0),
                    new Decimal(0),
                    new Decimal(0),
                ),
                1,
                new Place(value, 0, 0, 0),
                0,
                1,
                false,
                false,
            ),
            undefined,
            undefined,
            undefined,
            undefined,
            0,
            DefaultStyle,
        );
        this.matrix = matrix;
    }

    /** One string per pattern, so a change can be noticed without comparing every light. */
    getSignature(): string {
        return this.matrix
            .map((row) => row.map((on) => (on ? '1' : '0')).join(''))
            .join('/');
    }

    getLayout(_context: RenderContext) {
        return {
            output: this,
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            width: 0,
            height: 0,
            ascent: 0,
            descent: 0,
            places: [],
            // A leaf has nothing of its own to report, as with Say.
            nearest: Infinity,
        };
    }

    occupiesSpace() {
        return false;
    }

    getOutput() {
        return [];
    }

    getBackground() {
        return undefined;
    }

    getShortDescription(locales: Locales) {
        return this.getDescription(locales);
    }

    getDescription(locales: Locales) {
        return locales
            .concretize((l) => l.output.MicroBitLights.defaultDescription, {
                count: countLit(this.matrix),
                rows: describeRows(this.matrix),
            })
            .toText()
            .trim();
    }

    getRepresentativeText() {
        return undefined;
    }

    getEntryAnimated() {
        return [];
    }

    isEmpty() {
        return true;
    }

    find(_check: (output: Output) => boolean) {
        return undefined;
    }

    gatherFaces(set: Set<SupportedFace>) {
        return set;
    }
}

export function toMicroBitLights(
    _project: Project,
    value: Value | undefined,
    namer: NameGenerator,
): MicroBitLights | undefined {
    if (!(value instanceof StructureValue)) return undefined;
    // Named by the code that made it, so a new picture is described as a change
    // to the same lights rather than as new output.
    return new MicroBitLights(
        value,
        toLightMatrix(getOutputInput(value, 0)),
        namer.getName(undefined, value),
    );
}
