import { getDocLocales } from '#locale/getDocLocales.ts';
import { getNameLocales } from '#locale/getNameLocales.ts';
import type Locales from '#locale/Locales.ts';
import StreamDefinition from '#nodes/StreamDefinition.ts';
import StructureType from '#nodes/StructureType.ts';
import type StructureDefinition from '#nodes/StructureDefinition.ts';
import type Context from '#nodes/Context.ts';
import type Type from '#nodes/Type.ts';
import type Evaluation from '#runtime/Evaluation.ts';
import type { StreamKind } from '#values/StreamValue.ts';
import type StructureValue from '#values/StructureValue.ts';
import TemporalStreamValue from '#values/TemporalStreamValue.ts';
import createStreamEvaluator from '#input/createStreamEvaluator.ts';
import { createAccelerationStructure } from '#input/MicroBit/Acceleration.ts';
import {
    RestingAcceleration,
    settledTilt,
    smoothTilt,
    type MicroBitAcceleration,
} from '#input/MicroBit/MicroBitEvents.ts';
import {
    listenToMicroBit,
    prepareMicroBit,
} from '#input/MicroBit/MicroBitSource.ts';

/**
 * How a micro:bit is tilted, as its acceleration in gravities. The board sends
 * about fifty readings a second; the stream takes the newest one each frame,
 * so a program reevaluates at most once a frame however fast the board talks.
 */
export default class MicroBitTilt extends TemporalStreamValue<
    StructureValue,
    MicroBitAcceleration
> {
    readonly kind: StreamKind = 'microbittilt';

    /** The newest reading not yet added, taken on the next tick. */
    private pending: MicroBitAcceleration | undefined = undefined;
    private unlisten: (() => void) | undefined = undefined;
    /** The running average of the board's readings, and the last one reported. */
    private smoothed: MicroBitAcceleration | undefined = undefined;
    private reported: MicroBitAcceleration | undefined = undefined;

    constructor(evaluation: Evaluation) {
        super(
            evaluation,
            evaluation.getEvaluator().project.shares.input.MicroBitTilt,
            createAccelerationStructure(
                evaluation.getEvaluator(),
                evaluation.getCreator(),
                RestingAcceleration,
            ),
            RestingAcceleration,
        );
    }

    /** Builds the value from a recorded reading alone, so a replay needs no board. */
    react(acceleration: MicroBitAcceleration) {
        this.add(
            createAccelerationStructure(
                this.evaluator,
                this.evaluator.project.shares.input.MicroBitTilt,
                acceleration,
            ),
            acceleration,
        );
    }

    tick() {
        if (this.pending === undefined) return;
        const reading = this.pending;
        this.pending = undefined;
        this.react(reading);
    }

    start() {
        prepareMicroBit();
        this.unlisten ??= listenToMicroBit((event) => {
            // Smoothed here rather than in react(), so a recording holds what was
            // shown and replaying it needs no board.
            if (event.kind !== 'acceleration') return;
            this.smoothed = smoothTilt(this.smoothed, event.acceleration);
            const settled = settledTilt(this.reported, this.smoothed);
            if (settled === undefined) return;
            this.reported = settled;
            this.pending = settled;
        });
    }

    stop() {
        this.unlisten?.();
        this.unlisten = undefined;
        this.pending = undefined;
        this.smoothed = undefined;
        this.reported = undefined;
    }

    getType(context: Context): Type {
        return context.project.shares.output.Acceleration.getTypeReference();
    }
}

export function createMicroBitTiltDefinition(
    locales: Locales,
    AccelerationType: StructureDefinition,
) {
    return StreamDefinition.make(
        getDocLocales(locales, (locale) => locale.input.MicroBitTilt.doc),
        getNameLocales(locales, (locale) => locale.input.MicroBitTilt.names),
        [],
        createStreamEvaluator(
            new StructureType(AccelerationType),
            MicroBitTilt,
            (evaluation) => new MicroBitTilt(evaluation),
            () => undefined,
        ),
        new StructureType(AccelerationType),
    );
}
