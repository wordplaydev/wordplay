/* eslint-disable @typescript-eslint/no-explicit-any */
import type LocaleText from '#locale/LocaleText.ts';
import getConceptName from '#locale/getConceptName.ts';
import type Evaluation from '#runtime/Evaluation.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import type { StepNumber } from '#runtime/Evaluator.ts';
import ListValue from '#values/ListValue.ts';
import NoneValue from '#values/NoneValue.ts';
import type Value from '#values/Value.ts';
import type { BasisTypeName } from '#basis/BasisConstants.ts';
import type Locales from '#locale/Locales.ts';
import type Expression from '#nodes/Expression.ts';
import type StreamDefinition from '#nodes/StreamDefinition.ts';
import SimpleValue from '#values/SimpleValue.ts';
import { must } from '#util/nullable.ts';

/**
 * A stable identifier for what kind of stream a `StreamValue` is.
 *
 * Nothing else in the runtime answers that question stably: `instanceof` can't
 * separate the family classes (Face, Hand, and Objects all extend
 * `CameraLandmarkStream`; Volume and Pitch extend `AudioStream`),
 * `constructor.name` doesn't survive minification, and a stream definition's
 * names are locale data. Audible re-evaluation cues need a key that is none of
 * those, since a cue names the stream that reacted.
 *
 * Every concrete `StreamValue` declares one, so a new stream is a compile error
 * until it says which kind it is and anything keyed by `StreamKind` gives it a
 * value.
 */
export type StreamKind =
    | 'beat'
    | 'button'
    | 'camera'
    | 'chat'
    | 'choice'
    | 'collision'
    | 'contour'
    | 'face'
    | 'hand'
    | 'key'
    | 'microbitbutton'
    | 'microbitgesture'
    | 'microbittilt'
    | 'motion'
    | 'now'
    | 'objects'
    | 'pitch'
    | 'placement'
    | 'pointer'
    | 'reaction'
    | 'scene'
    | 'speech'
    | 'spotlight'
    | 'time'
    | 'volume'
    | 'webpage';

export const MAX_STREAM_LENGTH = 256;

export default abstract class StreamValue<
    ValueType extends Value = Value,
    Raw = unknown,
> extends SimpleValue {
    /** The evaluator that processes this stream */
    readonly evaluator: Evaluator;

    /** The definition of this stream type */
    readonly definition: StreamDefinition;

    /** What kind of stream this is, for anything that must name a stream
     * without reading locale data. See StreamKind. */
    abstract readonly kind: StreamKind;

    /** The stream of values */
    values: { value: ValueType; stepIndex: StepNumber }[] = [];

    /** Listeners watching this stream */
    /** A reactor takes the raw event as `unknown` rather than this stream's own
     *  `Raw`, so the list's type is the same for every stream. Naming `Raw` here
     *  would make one stream type unassignable to another under
     *  `strictFunctionTypes`, which is what the old `any` was hiding. */
    reactors: ((
        stream: StreamValue<Value, unknown>,
        raw: unknown,
        silent: boolean,
    ) => void)[] = [];

    constructor(
        evaluation: Evaluation,
        definition: StreamDefinition,
        initalValue: ValueType,
        initialRaw: Raw,
    ) {
        super(evaluation.getCreator());

        this.evaluator = evaluation.getEvaluator();
        this.definition = definition;

        this.add(initalValue, initialRaw);
    }

    getDescription() {
        return (l: LocaleText) => getConceptName(l, 'stream');
    }

    isEqualTo(value: Value): boolean {
        return value === this;
    }

    /** Defines how the stream should process a raw input value from the past */
    abstract react(raw: Raw): void;

    add(value: ValueType, raw: Raw, silent = false) {
        // Ignore values during stepping — except a stream's first value: creation
        // happens during evaluation itself (including stepping re-runs), and a
        // stream must always have an initial value to resolve to.
        if (
            this.values.length > 0 &&
            !this.evaluator.isReplayingInputs() &&
            this.evaluator.isStepping()
        )
            return;

        // Update the time.
        this.values.push({ value, stepIndex: this.evaluator.getStepIndex() });

        // Limit the array length to avoid leaking memory.
        const oldest = Math.max(0, this.values.length - MAX_STREAM_LENGTH);
        this.values = this.values.slice(oldest, oldest + MAX_STREAM_LENGTH);

        // Notify subscribers (almost certainly an Evaluator) of the state change.
        // Some streams are silent, like Random, and only generate values on demand.
        // We still notify, but rely on Evaluator to not react. It still needs
        // to know that it happened though, for replay.
        this.notify(raw, silent);
    }

    getBasisTypeName(): BasisTypeName {
        return 'stream';
    }

    getFirstStepIndex() {
        // The constructor adds an initial value, and trimming keeps one.
        return must(this.values[0], 'a first stream value').stepIndex;
    }

    /** The stream's first recorded value, a fallback when stepping has rewound before its history. */
    getFirstValue(): ValueType | undefined {
        return this.values[0]?.value;
    }

    latest(): ValueType | undefined {
        const latest = this.latestEntry();

        // Find the last value prior to the current evaluator index.
        // Note that streams always have a starting value, so it should never be possible that the filter is empty.
        return latest?.value;
    }

    latestEntry(): { value: ValueType; stepIndex: StepNumber } | undefined {
        // Find the last value prior to the current evaluator index.
        return this.values
            .filter((val) => val.stepIndex <= this.evaluator.getStepIndex())
            .at(-1);
    }

    at(requestor: Expression, index: number): Value {
        // Get the latest value (based on the current evaluator time)
        const latest = this.latest();

        // Find the position of the latest value.
        let position = this.values.findIndex((val) => val.value === latest);

        // Step back -index- number of times.
        position -= index;

        // Return the value at the position.
        const at = this.values[position];
        return position >= 0 && at !== undefined
            ? at.value
            : new NoneValue(requestor);
    }

    range(requestor: Expression, count: number): Value {
        // End at the latest value as of the evaluator's current time, as `at` does, and never start
        // before the first: a negative start counted from the end, so asking for more values than
        // the stream held returned only the newest few.
        const latest = this.latest();
        const end = this.values.findIndex((val) => val.value === latest) + 1;
        return new ListValue(
            requestor,
            this.values
                .slice(Math.max(0, end - count), end)
                .map((val) => val.value),
        );
    }

    listen(
        listener: (
            stream: StreamValue<Value, unknown>,
            raw: unknown,
            silent: boolean,
        ) => void,
    ) {
        this.reactors.push(listener);
    }

    ignore(
        listener: (
            stream: StreamValue<Value, unknown>,
            raw: unknown,
            silent: boolean,
        ) => void,
    ) {
        this.reactors = this.reactors.filter((l) => l !== listener);
    }

    notify(raw: Raw, silent: boolean) {
        // Tell each reactor that this stream changed.
        this.reactors.forEach((reactor) => reactor(this, raw, silent));
    }

    /** Should produce valid Wordplay code string representing the stream's name */
    toWordplay(locales?: Locales): string {
        return locales
            ? this.getPreferredName(locales)
            : // Every stream definition comes from the basis, which names each.
              must(
                  this.definition.names.getNames()[0],
                  "a stream definition's name",
              );
    }

    getPreferredName(locales: Locales) {
        return locales.getName(this.definition.names);
    }

    /** Should return named values on the stream. */
    resolve(): Value | undefined {
        return undefined;
    }

    getRepresentativeText(locales: Locales): string {
        return this.definition.getPreferredName(locales.getLocales());
    }

    /** Should start whatever is necessary to start listening to data stream. */
    abstract start(): void;

    /** Should do whatever cleanup is necessary to stop listening to a data stream */
    abstract stop(): void;

    getSize() {
        // Estimate based on most recent value.
        return this.values.length * (this.values.at(-1)?.value.getSize() ?? 0);
    }
}
