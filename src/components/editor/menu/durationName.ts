import type Locales from '#locale/Locales.ts';
import type { LocaleTextAccessor } from '#locale/Locales.ts';
import type Node from '#nodes/Node.ts';
import NumberLiteral from '#nodes/NumberLiteral.ts';
import {
    Dot,
    Eighth,
    Half,
    Quarter,
    Sixteenth,
    Whole,
} from '#output/Music/durations.ts';

const Descriptions: Record<string, LocaleTextAccessor> = {
    [Whole]: (l) => l.ui.source.cursor.insertWholeNote,
    [Whole + Dot]: (l) => l.ui.source.cursor.insertDottedWholeNote,
    [Half]: (l) => l.ui.source.cursor.insertHalfNote,
    [Half + Dot]: (l) => l.ui.source.cursor.insertDottedHalfNote,
    [Quarter]: (l) => l.ui.source.cursor.insertQuarterNote,
    [Quarter + Dot]: (l) => l.ui.source.cursor.insertDottedQuarterNote,
    [Eighth]: (l) => l.ui.source.cursor.insertEighthNote,
    [Eighth + Dot]: (l) => l.ui.source.cursor.insertDottedEighthNote,
    [Sixteenth]: (l) => l.ui.source.cursor.insertSixteenthNote,
    [Sixteenth + Dot]: (l) => l.ui.source.cursor.insertDottedSixteenthNote,
};

/** What choosing a number with a note length does, which says how many beats it
 *  lasts. The glyphs alone (𝅗𝅥, 𝅘𝅥𝅮) mean little to someone new to notation. */
export function getDurationDescription(
    node: Node,
    locales: Locales,
): string | undefined {
    const unit =
        node instanceof NumberLiteral ? node.unit?.toWordplay() : undefined;
    const path = unit === undefined ? undefined : Descriptions[unit];
    return path === undefined ? undefined : locales.getPrimaryPlainText(path);
}
