import type Locales from '#locale/Locales.ts';
import { getLanguageScripts } from '#locale/LanguageCode.ts';
import type { Script } from '#locale/Scripts.ts';
import type Node from '#nodes/Node.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import { Sym, type SymType } from '#nodes/Sym.ts';

/** The script each numeral system is written in. Roman numerals have none here:
 *  everyone who reads Latin knows them, and nobody counts in them. */
const NumeralScripts: Partial<Record<SymType, Script>> = {
    [Sym.HanNumeral]: 'Hani',
    [Sym.ThaiNumeral]: 'Thai',
    [Sym.BengaliNumeral]: 'Beng',
    [Sym.DevanagariNumeral]: 'Deva',
    [Sym.GujaratiNumeral]: 'Gujr',
    [Sym.GurmukhiNumeral]: 'Guru',
    [Sym.KannadaNumeral]: 'Knda',
    [Sym.TamilNumeral]: 'Taml',
    [Sym.TeluguNumeral]: 'Telu',
};

/**
 * Whether a suggested number is written in numerals that neither the reader nor
 * the project uses, so the menu can keep those together at the end. `120` can be
 * written a dozen ways, and they used to come before anything else.
 */
export default function isUnfamiliarNumeral(
    node: Node,
    anchor: Node | undefined,
    ...familiar: Locales[]
): boolean {
    if (!(node instanceof NumberLiteral)) return false;
    if (node.number.isSymbol(Sym.Base))
        return !(
            anchor instanceof NumberLiteral && anchor.number.isSymbol(Sym.Base)
        );
    const system = node.getNumeralSym();
    if (system === undefined) return false;
    // More of what is already written is always familiar.
    if (anchor instanceof NumberLiteral && anchor.getNumeralSym() === system)
        return false;
    const script = NumeralScripts[system];
    return (
        script === undefined ||
        !familiar.some((locales) =>
            locales
                .getLocales()
                .some((locale) =>
                    getLanguageScripts(locale.language).includes(script),
                ),
        )
    );
}
