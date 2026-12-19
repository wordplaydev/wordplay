/**
 * Whether the files generated from locale text are current. Two questions at
 * two prices: whether each locale's assembled `<code>.json` matches its
 * sections (cheap, and the silent failure in adding a string), and whether the
 * artifacts built from every locale at once still match (a basis per locale,
 * ~12s). The second is the same check `localeArtifactsSync.test.ts` runs.
 */

import fs from 'node:fs';
import type LocaleText from '#locale/LocaleText.ts';
import { isLocaleText } from '#locale/isLocaleText.ts';
import { buildHowToBundle } from '#util/verify-locales/buildHowTos.ts';
import generateChoosePrompts from '#util/verify-locales/generateChoosePrompts.ts';
import generateManifests from '#util/verify-locales/generateManifests.ts';
import generateNameIndex from '#util/verify-locales/generateNameIndex.ts';
import {
    getMonolithPath,
    readLocale,
} from '#util/verify-locales/localeFiles.ts';
import { collectingLog } from '#util/verify-locales/Log.ts';

/** JSON with keys sorted, so two documents compare by content, not key order. */
function canonical(value: unknown): string {
    return JSON.stringify(value, (_key, inner: unknown) =>
        inner !== null && typeof inner === 'object' && !Array.isArray(inner)
            ? Object.fromEntries(
                  Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)),
              )
            : inner,
    );
}

/**
 * Whether a locale's assembled document is missing or older than its sections.
 * Everything that reads a locale reads the assembly, so after a section edit
 * `locales-fix` silently compares against the old shape until it is rebuilt.
 */
export function isAssemblyStale(locale: string): boolean {
    const { log } = collectingLog();
    const sections = readLocale(log, locale);
    if (sections === undefined) return false;
    const file = getMonolithPath(locale);
    if (!fs.existsSync(file)) return true;
    try {
        const assembled: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
        const { $schema: _schema, ...rest } = isRecord(assembled)
            ? assembled
            : {};
        return canonical(rest) !== canonical(sections);
    } catch {
        return true;
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export type ArtifactCheck = {
    /** What the artifact is, as a contributor would look for it. */
    name: string;
    stale: boolean;
    /** Problems the generator reported, which mean "couldn't tell". */
    problems: string[];
};

/** Rebuild every cross-locale artifact in memory and say which differ. */
export async function checkArtifacts(
    locales: string[],
): Promise<ArtifactCheck[]> {
    const texts: LocaleText[] = [];
    for (const locale of locales) {
        const { log } = collectingLog();
        const text = readLocale(log, locale);
        if (isLocaleText(text)) texts.push(text);
    }

    const check = async (
        name: string,
        generate: (
            log: ReturnType<typeof collectingLog>['log'],
        ) => Promise<boolean>,
    ): Promise<ArtifactCheck> => {
        const { log, lines } = collectingLog();
        const stale = await generate(log);
        return {
            name,
            stale: stale || log.errorCount > 0,
            problems: log.errorCount > 0 ? lines : [],
        };
    };

    return [
        await check('static/locales/names.json', (log) =>
            generateNameIndex(log, texts, false),
        ),
        await check('src/locale/choosePrompts.generated.ts', (log) =>
            generateChoosePrompts(log, texts, false),
        ),
        await check('static/manifests/', (log) =>
            generateManifests(log, texts, false),
        ),
        await check('how-to bundles (<locale>-how.json)', async (log) => {
            for (const locale of locales)
                await buildHowToBundle(log, locale, false);
            return false;
        }),
    ];
}
