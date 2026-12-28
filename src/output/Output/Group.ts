import { getTypeName } from '#locale/getNameLocales.ts';
import { getOutputContentTypeNames } from '#output/Output/outputContentTypeNames.ts';
import { pickReadableName } from '#locale/getConceptName.ts';
import StructureValue from '#values/StructureValue.ts';
import {
    SupportedFontsFamiliesType,
    type SupportedFace,
} from '#basis/faces/Fonts.ts';
import toStructure from '#basis/toStructure.ts';
import { describeColorLocalized } from '#output/Color/BasicColors.ts';
import { getBind } from '#locale/getBind.ts';
import type Locales from '#locale/Locales.ts';
import { GROUP_SYMBOL, TYPE_SYMBOL } from '#parser/Symbols.ts';
import type Evaluator from '#runtime/Evaluator.ts';
import type Value from '#values/Value.ts';
import Arrangement from '#output/Arrangement/Arrangement.ts';
import type Color from '#output/Color/Color.ts';
import Matter, { toMatter } from '#output/physics/Matter.ts';
import Music from '#output/Music/Music.ts';
import MicroBitLights from '#output/MicroBit/MicroBitLights.ts';
import Output, { DefaultStyle } from '#output/Output/Output.ts';
import type Place from '#output/Place/Place.ts';
import type Pose from '#output/animation/Pose.ts';
import type { DefinitePose } from '#output/animation/Pose.ts';
import type RenderContext from '#output/RenderContext.ts';
import Say from '#output/Output/Say.ts';
import resolveBubbles from '#output/Bubble/resolveBubbles.ts';
import type Sequence from '#output/animation/Sequence.ts';
import type { NameGenerator } from '#output/Output/Stage.ts';
import TextValue from '#values/TextValue.ts';
import {
    getTypeStyle,
    toArrangement,
    toOutputList,
} from '#output/Output/toOutput.ts';
import { getOutputInput } from '#output/Output/Valued.ts';
import { derived, firstName } from '#output/Output/basisNames.ts';

export function createGroupType(locales: Locales) {
    const layout = firstName(locales, (l) => l.output.Group.layout);
    const content = firstName(locales, (l) => l.output.Group.content);
    const place = firstName(locales, (l) => l.output.Formation.place);
    return toStructure(`
    ${getBind(locales, (locale) => locale.output.Group, TYPE_SYMBOL)} ${getTypeName(locales, (l) => l.output.Output.names)}(
        ${getBind(locales, (locale) => locale.output.Group.layout)}•${getTypeName(locales, (l) => l.output.Arrangement.names)}
        ${getBind(
            locales,
            (locale) => locale.output.Group.content,
        )}•[${getOutputContentTypeNames(locales)}|ø]
        ${getBind(locales, (locale) => locale.output.Group.size)}•${'#m|ø: ø'}
    ${getBind(
        locales,
        (locale) => locale.output.Group.face,
    )}•${SupportedFontsFamiliesType}${'|ø: ø'}
    ${getBind(locales, (locale) => locale.output.Group.place)}•📍|ø: ø
    ${getBind(locales, (locale) => locale.output.Group.name)}•""|ø: ø
    ${getBind(locales, (locale) => locale.output.Group.description)}•""|ø: ø
    ${getBind(locales, (locale) => locale.output.Group.selectable)}•?: ⊥
    ${getBind(locales, (locale) => locale.output.Group.color)}•🌈${'|ø: ø'}
    ${getBind(
        locales,
        (locale) => locale.output.Group.background,
    )}•${getTypeName(locales, (l) => l.output.Color.names)}${'|ø: ø'}
    ${getBind(locales, (locale) => locale.output.Group.opacity)}•%${'|ø: ø'}
    ${getBind(locales, (locale) => locale.output.Group.offset)}•📍|ø: ø
    ${getBind(locales, (locale) => locale.output.Group.rotation)}•#°${'|ø: ø'}
    ${getBind(locales, (locale) => locale.output.Group.scale)}•#${'|ø: ø'}
    ${getBind(locales, (locale) => locale.output.Group.flipx)}•?${'|ø: ø'}
    ${getBind(locales, (locale) => locale.output.Group.flipy)}•?${'|ø: ø'}
    ${getBind(locales, (locale) => locale.output.Group.entering)}•ø|🤪|💃: ø
    ${getBind(locales, (locale) => locale.output.Group.resting)}•ø|🤪|💃: ø
    ${getBind(locales, (locale) => locale.output.Group.moving)}•ø|🤪|💃: ø
    ${getBind(locales, (locale) => locale.output.Group.exiting)}•ø|🤪|💃: ø
    ${getBind(locales, (locale) => locale.output.Group.duration)}•#s: 0.25s
    ${getBind(locales, (locale) => locale.output.Group.style)}•${locales
        .getLocales()
        .map((locale) =>
            Object.values(locale.output.Easing).map(
                (id) => `"${id}"/${locale.language}`,
            ),
        )
        .flat()
        .join('|')}: "${DefaultStyle}"
    ${getBind(locales, (locale) => locale.output.Group.matter)}•${getTypeName(locales, (l) => l.output.Matter.names)}|ø: ø
    ) (
        ${getBind(
            locales,
            (locale) => locale.output.Group.places,
        )}: ${layout}•${getTypeName(locales, (l) => l.output.Formation.names)} ? ${content}.translate(ƒ(_ index•#) ${layout}.${place}(index ${content}.length())) ø
    )`);
}

export default class Group extends Output {
    readonly content: (Output | null)[];
    readonly layout: Arrangement;
    readonly matter: Matter | undefined;

    private _description: string | undefined = undefined;

    constructor(
        value: Value,
        layout: Arrangement,
        content: (Output | null)[],
        matter: Matter | undefined,
        size: number | undefined = undefined,
        face: SupportedFace | undefined = undefined,
        place: Place | undefined = undefined,
        name: TextValue | string,
        description: TextValue | undefined,
        selectable: boolean,
        background: Color | undefined,
        pose: DefinitePose,
        entering: Pose | Sequence | undefined = undefined,
        resting: Pose | Sequence | undefined = undefined,
        moving: Pose | Sequence | undefined = undefined,
        exiting: Pose | Sequence | undefined = undefined,
        duration: number,
        style: string,
    ) {
        super(
            value,
            size,
            face,
            place,
            name,
            description,
            selectable,
            background,
            pose,
            entering,
            resting,
            moving,
            exiting,
            duration,
            style,
        );

        this.content = content;
        this.layout = layout;
        this.matter = matter;
    }

    getLayout(context: RenderContext) {
        const layout = this.layout.getLayout(this.content, context);
        // Bubbles are resolved here rather than in each of the four
        // arrangements: this is the one place that has every child, the place
        // the arrangement gave it, and a single point to return the answer from.
        // A child's own layout is memoized, so asking again costs a lookup.
        const { sides, overflow } = resolveBubbles(
            layout.places.map(([output, place]) => {
                const child = output.getLayout(context);
                return {
                    output,
                    place,
                    width: child.width,
                    height: child.height,
                    overflow: child.overflow,
                };
            }),
            {
                left: layout.left,
                right: layout.right,
                top: layout.top,
                bottom: layout.bottom,
            },
            context,
        );
        return {
            output: this,
            left: layout.left,
            top: layout.top,
            right: layout.right,
            bottom: layout.bottom,
            width: layout.width,
            height: layout.height,
            ascent: layout.height,
            descent: 0,
            places: layout.places,
            nearest: layout.nearest,
            // Passed up rather than folded in: only the stage turns overflow
            // into bounds, since only the stage's bounds reach the camera.
            overflow,
            sides,
        };
    }

    getOutput() {
        return this.content;
    }

    find(check: (output: Output) => boolean): Output | undefined {
        for (const output of this.content) {
            if (output !== null) {
                if (check(output)) return output;
            }
        }
        return undefined;
    }

    getSays(): Say[] {
        const says: Say[] = [];
        for (const child of this.content) {
            if (child instanceof Say) says.push(child);
            else if (child instanceof Group) says.push(...child.getSays());
        }
        return says;
    }

    /** The `Say`s carried by speech bubbles on the content, recursively, in
     * source order. Kept apart from `getSays` because a bubble is already the
     * visual rendering of what it speaks, so it must not also be captioned. */
    getBubbleSays(): Say[] {
        const says: Say[] = [];
        for (const child of this.content) {
            const say = child?.getBubbleSay();
            if (say !== undefined) says.push(say);
            if (child instanceof Group) says.push(...child.getBubbleSays());
        }
        return says;
    }

    /** Every micro:bit display in the content, recursively, in source order. */
    getMicroBitLights(): MicroBitLights[] {
        const lights: MicroBitLights[] = [];
        for (const child of this.content) {
            if (child instanceof MicroBitLights) lights.push(child);
            else if (child instanceof Group)
                lights.push(...child.getMicroBitLights());
        }
        return lights;
    }

    /** All the music in the content, recursively, in source order. */
    getMusic(): Music[] {
        const music: Music[] = [];
        for (const child of this.content) {
            if (child instanceof Music) music.push(child);
            else if (child instanceof Group) music.push(...child.getMusic());
        }
        return music;
    }

    getBackground(): Color | undefined {
        throw new Error('Method not implemented.');
    }

    getShortDescription(locales: Locales) {
        return this.name instanceof TextValue
            ? this.name.text
            : locales.getPrimaryPlainText(
                  (l) => pickReadableName(l.output.Group.names) ?? '',
              );
    }

    getDescription(locales: Locales) {
        if (this._description === undefined) {
            const bg = this.background;
            const colorDescription = bg
                ? describeColorLocalized(
                      locales,
                      bg.lightness.toNumber(),
                      bg.chroma.toNumber(),
                      bg.hue.toNumber(),
                  )
                : undefined;
            this._description = locales
                .concretize((l) => l.output.Group.defaultDescription, {
                    name:
                        this.name instanceof TextValue
                            ? this.name.text
                            : undefined,
                    layout: this.layout.getDescription(this.content, locales),
                    pose: this.pose.getDescription(locales),
                    color: colorDescription,
                })
                .toText()
                .trim();
        }
        return this._description;
    }

    getRepresentativeText(locales: Locales) {
        for (const output of this.content) {
            const text = output
                ? output.getRepresentativeText(locales)
                : undefined;
            if (text) return text;
        }
        // No text? Just give a stage symbol.
        return GROUP_SYMBOL;
    }

    isEmpty() {
        return this.content.every((c) => c === null || c.isEmpty());
    }

    getEntryAnimated(): Output[] {
        return [
            ...(this.entering !== undefined ? [this] : []),
            ...this.content.reduce((list: Output[], out) => {
                return [...list, ...(out ? out.getEntryAnimated() : [])];
            }, []),
        ];
    }

    gatherFaces(set: Set<SupportedFace>): Set<SupportedFace> {
        for (const output of this.content) {
            if (output !== null) {
                output.gatherFaces(set);
            }
        }
        return set;
    }
}

export function toGroup(
    evaluator: Evaluator,
    value: Value | undefined,
    namer: NameGenerator,
): Group | undefined {
    if (!(value instanceof StructureValue)) return undefined;

    const project = evaluator.project;
    // A formation's places are computed by the group's own body, during evaluation.
    const layout = toArrangement(
        project,
        getOutputInput(value, 0),
        derived(project.shares.output.Group, value, 0),
    );
    const content = toOutputList(evaluator, getOutputInput(value, 1), namer);
    const AfterStyleIndex = 22;
    const matter = toMatter(getOutputInput(value, AfterStyleIndex));

    const {
        size,
        face: font,
        place,
        name,
        description,
        selectable,
        background,
        pose,
        resting: rest,
        entering: enter,
        moving: move,
        exiting: exit,
        duration,
        style,
    } = getTypeStyle(project, value, 2);

    return layout &&
        content &&
        duration !== undefined &&
        style !== undefined &&
        pose &&
        selectable !== undefined
        ? new Group(
              value,
              layout,
              content,
              matter,
              size,
              font,
              place,
              namer?.getName(name?.text, value) ?? `${value.creator.id}`,
              description,
              selectable,
              background,
              pose,
              enter,
              rest,
              move,
              exit,
              duration,
              style,
          )
        : undefined;
}
