import { getDocLocales } from '#locale/getDocLocales.ts';
import { getNameLocales } from '#locale/getNameLocales.ts';
import type Locales from '#locale/Locales.ts';
import StreamDefinition from '#nodes/StreamDefinition.ts';
import StreamType from '#nodes/StreamType.ts';
import TextType from '#nodes/TextType.ts';
import type Evaluation from '#runtime/Evaluation.ts';
import StreamValue, { type StreamKind } from '#values/StreamValue.ts';
import TextValue from '#values/TextValue.ts';
import createStreamEvaluator from '#input/createStreamEvaluator.ts';
import {
    DefaultGesture,
    isMomentaryGesture,
    type MicroBitGestureName,
} from '#input/MicroBit/MicroBitEvents.ts';
import {
    listenToMicroBit,
    prepareMicroBit,
} from '#input/MicroBit/MicroBitSource.ts';

/** The last gesture a micro:bit recognized, such as 'shake' or 'face down'. */
export default class MicroBitGesture extends StreamValue<
    TextValue,
    MicroBitGestureName
> {
    readonly kind: StreamKind = 'microbitgesture';

    private unlisten: (() => void) | undefined = undefined;

    constructor(evaluation: Evaluation) {
        super(
            evaluation,
            evaluation.getEvaluator().project.shares.input.MicroBitGesture,
            new TextValue(evaluation.getCreator(), DefaultGesture),
            DefaultGesture,
        );
    }

    react(gesture: MicroBitGestureName) {
        // A board lying still repeats its orientation, so only a change of one is news. A shake or
        // a fall is an event, and the "no gesture" ignored between two shakes would make the
        // second look like a repeat, so those always count (#1515).
        if (!isMomentaryGesture(gesture) && this.latest()?.text === gesture)
            return;
        this.add(new TextValue(this.creator, gesture), gesture);
    }

    start() {
        prepareMicroBit();
        this.unlisten ??= listenToMicroBit((event) => {
            if (event.kind === 'gesture') this.react(event.gesture);
        });
    }

    stop() {
        this.unlisten?.();
        this.unlisten = undefined;
    }

    getType() {
        return StreamType.make(TextType.make());
    }
}

export function createMicroBitGestureDefinition(locales: Locales) {
    return StreamDefinition.make(
        getDocLocales(locales, (locale) => locale.input.MicroBitGesture.doc),
        getNameLocales(locales, (locale) => locale.input.MicroBitGesture.names),
        [],
        createStreamEvaluator(
            TextType.make(),
            MicroBitGesture,
            (evaluation) => new MicroBitGesture(evaluation),
            () => undefined,
        ),
        TextType.make(),
    );
}
