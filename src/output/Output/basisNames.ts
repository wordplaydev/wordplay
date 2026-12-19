import DefaultLocale from '#locale/DefaultLocale.ts';
import { getLocaleNames } from '#locale/getInputLocales.ts';
import type Locales from '#locale/Locales.ts';
import type LocaleText from '#locale/LocaleText.ts';
import type { NameAndDoc } from '#locale/LocaleText.ts';
import Bind from '#nodes/Bind.ts';
import type StructureDefinition from '#nodes/StructureDefinition.ts';
import type StructureValue from '#values/StructureValue.ts';
import type Value from '#values/Value.ts';

/**
 * One bare name, for the two places a full `getBind` can't go: a function type's
 * parameter, which takes no doc, and a reference in a structure's body, where the language
 * tags every name carries (`glyph/en`) are not part of the name being referred to.
 *
 * The first name any chosen locale supplies, in the order `getBind` declares them, so it
 * is always one of the names the bind actually has.
 */
export function firstName(
    locales: Locales,
    select: (locale: LocaleText) => NameAndDoc,
): string {
    // en-US last, and never nothing: an untranslated name is dropped by `getLocaleNames`,
    // and an empty reference here would make this structure's body a different shape in
    // that locale — which the name index pairs definitions by position and so can't line up.
    for (const locale of [...locales.getLocales(), DefaultLocale]) {
        const [first] = getLocaleNames(select(locale), locale);
        if (first !== undefined) return first.getName();
    }
    return '';
}

/**
 * The value of one of a structure's own binds, by position in its block.
 *
 * By position rather than by name because the name is locale data: the same bind is
 * `glyphs` for one reader and something else for another, and a converter has the project
 * rather than the reader's locales.
 */
export function derived(
    definition: StructureDefinition,
    value: StructureValue,
    index: number,
): Value | undefined {
    const bind = definition.expression?.statements.filter(
        (statement): statement is Bind => statement instanceof Bind,
    )[index];
    return bind === undefined ? undefined : value.resolve(bind.names);
}
