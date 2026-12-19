import { withoutAddedItalics } from '#db/projects/addedItalics.ts';
import { isMachineTranslated } from '#locale/LocaleText.ts';
import type LocaleText from '#locale/LocaleText.ts';
import { withoutAnnotations } from '#locale/withoutAnnotations.ts';
import { classifyPair } from '#util/verify-locales/classifyLocalePath.ts';
import { getKeyTemplatePairs } from '#util/verify-locales/LocalePath.ts';
import type Log from '#util/verify-locales/Log.ts';

/**
 * Find slashes a translation put around a name in plain text. The translator is
 * told that `/Text/` names something on screen, and wrote it into a `[plain]`
 * message in 30 locales, where a reader saw the slashes. `translateLocale`
 * removes them as they arrive, so this repairs what is already on disk. Only
 * machine translations: a person's slashes may be meant.
 */
export default function checkAddedSlashes(
    log: Log,
    source: LocaleText,
    target: LocaleText,
    fix: boolean,
): LocaleText {
    const revised = fix ? structuredClone(target) : target;
    const found: string[] = [];
    for (const pair of getKeyTemplatePairs(revised)) {
        if (pair.top() || classifyPair(pair) !== 'plain') continue;
        const english = pair.resolve(source);
        if (english === undefined) continue;
        const clean = (text: string, original: string | undefined) =>
            original === undefined || !isMachineTranslated(text)
                ? text
                : withoutAddedItalics(withoutAnnotations(original), text);
        const value = pair.value;
        const cleaned = Array.isArray(value)
            ? value.map((text, index) =>
                  clean(
                      text,
                      Array.isArray(english) ? english[index] : english,
                  ),
              )
            : clean(value, Array.isArray(english) ? english[0] : english);
        if (String(cleaned) === String(value)) continue;
        found.push(pair.toString());
        if (fix) pair.repair(revised, cleaned);
    }
    if (found.length > 0)
        log.bad(
            `${found.length} plain string(s) show slashes their English doesn't have${fix ? '; removed them' : '; run locales-fix to remove them'}: ${found.slice(0, 20).join(', ')}`,
        );
    return revised;
}
