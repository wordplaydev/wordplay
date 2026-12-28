import { getBind } from '#locale/getBind.ts';
import type { EvaluationNode } from '#runtime/Evaluation.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import NumberValue from '#values/NumberValue.ts';
import toStructure from '#basis/toStructure.ts';
import type Locales from '#locale/Locales.ts';
import StructureValue from '#values/StructureValue.ts';
import type { MicroBitAcceleration } from '#input/MicroBit/MicroBitEvents.ts';

/** What MicroBitTilt reports: acceleration along three axes, in gravities, so a reading scales straight into a position. */
export function createAccelerationType(locales: Locales) {
    return toStructure(`
    ${getBind(locales, (locale) => locale.input.Acceleration, '•')}(
        ${getBind(locales, (locale) => locale.input.Acceleration.x)}•#
        ${getBind(locales, (locale) => locale.input.Acceleration.y)}•#
        ${getBind(locales, (locale) => locale.input.Acceleration.z)}•#
    )
`);
}

export function createAccelerationStructure(
    evaluator: Evaluator,
    creator: EvaluationNode,
    acceleration: MicroBitAcceleration,
): StructureValue {
    return StructureValue.make(
        evaluator,
        creator,
        evaluator.project.shares.output.Acceleration,
        new NumberValue(creator, acceleration.x),
        new NumberValue(creator, acceleration.y),
        new NumberValue(creator, acceleration.z),
    );
}
