import { getDocLocales } from '#locale/getDocLocales.ts';
import { getNameLocales } from '#locale/getNameLocales.ts';
import type Locales from '#locale/Locales.ts';
import Bind from '#nodes/Bind.ts';
import BooleanType from '#nodes/BooleanType.ts';
import StreamDefinition from '#nodes/StreamDefinition.ts';
import StreamType from '#nodes/StreamType.ts';
import TextLiteral from '#nodes/TextLiteral.ts';
import TextType from '#nodes/TextType.ts';
import type Evaluation from '#runtime/Evaluation.ts';
import BoolValue from '#values/BoolValue.ts';
import StreamValue, { type StreamKind } from '#values/StreamValue.ts';
import TextValue from '#values/TextValue.ts';
import createStreamEvaluator from '#input/createStreamEvaluator.ts';
import type { MicroBitButtonEvent } from '#input/MicroBit/MicroBitEvents.ts';
import {
    listenToMicroBit,
    prepareMicroBit,
} from '#input/MicroBit/MicroBitSource.ts';

/** Whether one of a micro:bit's buttons is held: A, B, or the touch-sensitive logo. */
export default class MicroBitButton extends StreamValue<
    BoolValue,
    MicroBitButtonEvent | undefined
> {
    readonly kind: StreamKind = 'microbitbutton';

    button: string;
    private unlisten: (() => void) | undefined = undefined;

    constructor(evaluation: Evaluation, button: string) {
        super(
            evaluation,
            evaluation.getEvaluator().project.shares.input.MicroBitButton,
            new BoolValue(evaluation.getCreator(), false),
            undefined,
        );
        this.button = button;
    }

    configure(button: string) {
        this.button = button;
    }

    /** Every button's events are recorded, so a replay filters them the same way the live stream did. */
    react(event: MicroBitButtonEvent | undefined) {
        if (event === undefined || event.button !== this.button) return;
        // A held button reports twice (short, then long press); the stream changes once.
        if (this.latest()?.bool === event.down) return;
        this.add(new BoolValue(this.creator, event.down), event);
    }

    start() {
        prepareMicroBit();
        this.unlisten ??= listenToMicroBit((event) => {
            if (event.kind === 'button') this.react(event.event);
        });
    }

    stop() {
        this.unlisten?.();
        this.unlisten = undefined;
    }

    getType() {
        return StreamType.make(BooleanType.make());
    }
}

export function createMicroBitButtonDefinition(locales: Locales) {
    const ButtonBind = Bind.make(
        getDocLocales(
            locales,
            (locale) => locale.input.MicroBitButton.button.doc,
        ),
        getNameLocales(
            locales,
            (locale) => locale.input.MicroBitButton.button.names,
        ),
        TextType.make(),
        TextLiteral.make('A'),
    );
    return StreamDefinition.make(
        getDocLocales(locales, (locale) => locale.input.MicroBitButton.doc),
        getNameLocales(locales, (locale) => locale.input.MicroBitButton.names),
        [ButtonBind],
        createStreamEvaluator(
            BooleanType.make(),
            MicroBitButton,
            (evaluation) =>
                new MicroBitButton(
                    evaluation,
                    evaluation.get(ButtonBind.names, TextValue)?.text ?? 'A',
                ),
            (stream, evaluation) =>
                stream.configure(
                    evaluation.get(ButtonBind.names, TextValue)?.text ?? 'A',
                ),
        ),
        BooleanType.make(),
    );
}
