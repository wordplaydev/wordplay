import { getTypeName } from '#locale/getNameLocales.ts';
import { getBind } from '#locale/getBind.ts';
import type Locales from '#locale/Locales.ts';
import toStructure from '#basis/toStructure.ts';
import Arrangement from '#output/Arrangement/Arrangement.ts';
import type Color from '#output/Color/Color.ts';
import type Output from '#output/Output/Output.ts';
import { toText } from '#output/Output/Phrase.ts';
import { getOutputInput } from '#output/Output/Valued.ts';
import { firstName } from '#output/Output/basisNames.ts';
import Place, { toPlace } from '#output/Place/Place.ts';
import type RenderContext from '#output/RenderContext.ts';
import ListValue from '#values/ListValue.ts';
import StructureValue from '#values/StructureValue.ts';
import type TextValue from '#values/TextValue.ts';
import type Value from '#values/Value.ts';

export function createFormationType(locales: Locales) {
    const index = firstName(locales, (l) => l.output.Formation.index);
    const count = firstName(locales, (l) => l.output.Formation.count);
    return toStructure(`
    ${getBind(locales, (locale) => locale.output.Formation, '•')} ${getTypeName(locales, (l) => l.output.Arrangement.names)}(
        ${getBind(locales, (locale) => locale.output.Formation.place)}•ƒ(${index}•# ${count}•#) 📍
        ${getBind(locales, (locale) => locale.output.Formation.description)}•""
    )
`);
}

/**
 * An arrangement whose places a program computes, so a creator can lay output out in any
 * shape that doesn't depend on how big the output is: a ring, a spiral, a wave.
 *
 * The places are computed by `Group`'s own body during evaluation, never here, so no
 * creator function runs while rendering; this only reads the answer.
 */
export class Formation extends Arrangement {
    /** One place per item of the group's content, ø items included, in content order. */
    readonly places: (Place | undefined)[];
    /** What shape the places make, in the creator's words, for screen readers. */
    readonly description: TextValue | undefined;

    constructor(
        value: Value,
        places: (Place | undefined)[],
        description: TextValue | undefined,
    ) {
        super(value);
        this.places = places;
        this.description = description;
    }

    getLayout(children: (Output | null)[], context: RenderContext) {
        // First where the function said, with the extent of everything placed there.
        const raw: [Output, number, number, number][] = [];
        let left = Infinity,
            right = -Infinity,
            bottom = Infinity,
            top = -Infinity;
        // Infinity, as in Free: an arrangement has no z of its own.
        let nearest = Infinity;
        children.forEach((child, index) => {
            if (child === null) return;
            const layout = child.getLayout(context);
            // No RTL mirroring: the places are authored, and a mirrored clock face is wrong.
            // Depth is never arranged, so the child's own z stands, as in every arrangement.
            const computed = this.places[index];
            const x = computed?.x ?? 0;
            const y = computed?.y ?? 0;
            const z = child.place?.z ?? 0;
            raw.push([child, x, y, z]);

            left = Math.min(left, x);
            right = Math.max(right, x + layout.width);
            bottom = Math.min(bottom, y);
            top = Math.max(top, y + layout.ascent);
            nearest = Math.min(nearest, z, layout.nearest);
        });
        if (raw.length === 0) left = right = bottom = top = 0;

        // Then moved so the shape's bottom left corner is the group's origin, as every other
        // arrangement lays out: a stage centres an unplaced group by its size alone, so a ring
        // drawn around the origin would otherwise sit half off the stage.
        const places: [Output, Place][] = raw.map(([child, x, y, z]) => [
            child,
            new Place(this.value, x - left, y - bottom, z),
        ]);

        return {
            output: this,
            left: 0,
            right: right - left,
            top: top - bottom,
            bottom: 0,
            width: right - left,
            height: top - bottom,
            places,
            nearest,
        };
    }

    getBackground(): Color | undefined {
        return undefined;
    }

    getDescription(output: (Output | null)[], locales: Locales) {
        return locales
            .concretize((l) => l.output.Formation.summary, {
                description: this.description?.text ?? '',
                count: output.filter((o) => o !== null).length,
            })
            .toText();
    }
}

/**
 * A formation, given the places its group computed for it. Without a group there are no
 * places, and everything sits at the group's origin.
 */
export function toFormation(
    value: Value | undefined,
    places: Value | undefined,
): Formation | undefined {
    if (!(value instanceof StructureValue)) return undefined;
    return new Formation(
        value,
        places instanceof ListValue
            ? places.values.map((place) => toPlace(place))
            : [],
        toText(getOutputInput(value, 1)),
    );
}
