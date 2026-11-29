/**
 * What a branch has done to localization and what each locale still needs,
 * read from files and git alone: free, and fast enough to show on every
 * `npm run l10n`. Nothing here repairs or translates; it is what the menu and
 * the translate picker are built from.
 */

import { execFileSync } from 'node:child_process';
import {
    isMachineTranslated,
    isRevised,
    isUnwritten,
} from '#locale/LocaleText.ts';
import {
    changedEnglish,
    driftSince,
    getCheckablePathKinds,
    getDriftBase,
    getTranslatedLocales,
    getTutorialSources,
    readJSON,
    WorkingTree,
    type EnglishChange,
    type TutorialSource,
} from '#util/verify-locales/drift.ts';
import {
    getSectionPath,
    LocaleSections,
    readLocale,
} from '#util/verify-locales/localeFiles.ts';
import { collectingLog } from '#util/verify-locales/Log.ts';
import { isAssemblyStale } from '#util/verify-locales/cli/artifacts.ts';
import { getTutorialPath } from '#util/verify-locales/TutorialSchema.ts';
import { getCheckableLocalePairs } from '#util/verify-locales/verifyLocale.ts';
import { getTranslatableTutorialPairs } from '#util/verify-locales/verifyTutorial.ts';
import type Tutorial from '../../../tutorial/Tutorial';
import {
    TutorialModes,
    type TutorialMode,
} from '../../../tutorial/TutorialMode';

/** How many translatable strings a document holds, by write status. Each string
 *  counts once, under its highest-priority marker, the way `docStatus` ranks. */
export type Counts = {
    strings: number;
    /** `$?`: falls back to English at runtime. */
    unwritten: number;
    /** `$!`: queued for re-translation. */
    revised: number;
    /** `$~`: machine translated and not yet reviewed. */
    machine: number;
};

export const NoCounts: Counts = {
    strings: 0,
    unwritten: 0,
    revised: 0,
    machine: 0,
};

/** Count one document's strings. An array (a markup document) is one string,
 *  since its write status is its first element's. */
export function countStatus(values: (string | string[])[]): Counts {
    const counts = { ...NoCounts };
    for (const value of values) {
        const texts = typeof value === 'string' ? [value] : value;
        counts.strings++;
        if (texts.some(isUnwritten)) counts.unwritten++;
        else if (texts.some(isRevised)) counts.revised++;
        else if (texts.some(isMachineTranslated)) counts.machine++;
    }
    return counts;
}

export function addCounts(a: Counts, b: Counts): Counts {
    return {
        strings: a.strings + b.strings,
        unwritten: a.unwritten + b.unwritten,
        revised: a.revised + b.revised,
        machine: a.machine + b.machine,
    };
}

/** Strings a translate run would buy: what is unwritten or revised. */
export const toTranslate = (counts: Counts) =>
    counts.unwritten + counts.revised;

export type LocaleStatus = {
    locale: string;
    /** Interface strings, from the locale's sections. */
    strings: Counts;
    tutorial: Record<TutorialMode, Counts>;
    /** Translations left behind by en-US edits since the branch point that
     *  nothing has queued yet; `l10n fix` queues them. */
    drift: number;
    /** Whether the branch changed this locale's own files. */
    touched: boolean;
    /** Whether `<code>.json` no longer matches the section files it is built
     *  from, so every tool reading it sees older text. */
    assemblyStale: boolean;
};

export type BranchStatus = {
    branch: string | undefined;
    /** The commit compared against, or undefined when git can't say. */
    base: string | undefined;
    /** en-US strings this branch reworded, which leave translations behind. */
    reworded: EnglishChange[];
    /** Files changed since the base, committed or not. */
    changed: string[];
    /** Files staged for the next commit. */
    staged: string[];
};

export type Status = {
    branch: BranchStatus;
    /** Whether en-US's assembly is behind its sections, the one that matters
     *  most: every locale is checked against it. */
    englishAssemblyStale: boolean;
    locales: LocaleStatus[];
};

function git(args: string[], cwd?: string): string[] | undefined {
    try {
        return execFileSync('git', args, {
            cwd,
            encoding: 'utf8',
            maxBuffer: 32 * 1024 * 1024,
            stdio: ['pipe', 'pipe', 'pipe'],
        })
            .split('\n')
            .filter((line) => line.length > 0);
    } catch {
        return undefined;
    }
}

/** Files staged for the next commit, as git spells them. */
export function stagedFiles(cwd?: string): string[] {
    return git(['diff', '--cached', '--name-only'], cwd) ?? [];
}

export function getBranchStatus(
    localeKinds: ReturnType<typeof getCheckablePathKinds>,
    tutorials: TutorialSource[],
    cwd?: string,
): BranchStatus {
    const base = process.env.WORDPLAY_LOCALES_BASE || getDriftBase(cwd);
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)?.[0];
    return {
        branch,
        base,
        reworded:
            base === undefined
                ? []
                : changedEnglish(
                      base,
                      WorkingTree,
                      localeKinds,
                      tutorials,
                      cwd,
                  ),
        changed:
            base === undefined
                ? []
                : [
                      ...(git(['diff', '--name-only', base, '--'], cwd) ?? []),
                      ...(git(
                          ['ls-files', '--others', '--exclude-standard'],
                          cwd,
                      ) ?? []),
                  ],
        staged: stagedFiles(cwd),
    };
}

/** Whether a changed path belongs to a locale's own files. */
export function isLocaleFile(file: string, locale: string): boolean {
    return (
        file.startsWith(`static/locales/${locale}/`) ||
        file.startsWith(`static/examples/${locale}/`)
    );
}

export function getLocaleStatus(
    locale: string,
    localeKinds: ReturnType<typeof getCheckablePathKinds>,
    tutorials: TutorialSource[],
    branch: BranchStatus,
): LocaleStatus {
    const { log } = collectingLog();
    const text = readLocale(log, locale);
    const strings =
        text === undefined
            ? NoCounts
            : countStatus(
                  getCheckableLocalePairs(text).map((pair) => pair.value),
              );

    const tutorial = {
        quick: NoCounts,
        complete: NoCounts,
    };
    for (const mode of TutorialModes) {
        const lessons = readJSON<Tutorial>(getTutorialPath(locale, mode));
        if (lessons !== undefined)
            tutorial[mode] = countStatus(
                getTranslatableTutorialPairs(lessons).map((pair) => pair.value),
            );
    }

    const { base } = branch;
    const drift =
        base === undefined || branch.reworded.length === 0
            ? 0
            : [
                  ...LocaleSections.map((section) =>
                      driftSince(
                          base,
                          getSectionPath('en-US', section),
                          getSectionPath(locale, section),
                          locale,
                          localeKinds,
                      ),
                  ),
                  ...tutorials.map(({ mode, kinds }) =>
                      driftSince(
                          base,
                          getTutorialPath('en-US', mode),
                          getTutorialPath(locale, mode),
                          locale,
                          kinds,
                      ),
                  ),
              ].reduce((sum, entries) => sum + entries.length, 0);

    return {
        locale,
        strings,
        tutorial,
        drift,
        touched: branch.changed.some((file) => isLocaleFile(file, locale)),
        assemblyStale: isAssemblyStale(locale),
    };
}

/** The whole status, for the named locales or every translated one. */
export function getStatus(requested: string[] = []): Status | string {
    const { log, lines } = collectingLog();
    const english = readLocale(log, 'en-US');
    if (english === undefined)
        return `Couldn't read the en-US locale.\n${lines.join('\n')}`;
    const localeKinds = getCheckablePathKinds(english);
    const tutorials = getTutorialSources();
    const branch = getBranchStatus(localeKinds, tutorials);

    const available = getTranslatedLocales();
    const unknown = requested.filter((locale) => !available.includes(locale));
    if (unknown.length > 0)
        return `No locale ${unknown.map((u) => `"${u}"`).join(', ')}. Locales are: ${available.join(', ')}.`;
    const locales = requested.length > 0 ? requested : available;
    return {
        branch,
        englishAssemblyStale: isAssemblyStale('en-US'),
        locales: locales.map((locale) =>
            getLocaleStatus(locale, localeKinds, tutorials, branch),
        ),
    };
}

/** Every content count of a locale, summed. */
export function totalCounts(status: LocaleStatus): Counts {
    return [status.tutorial.quick, status.tutorial.complete].reduce(
        addCounts,
        status.strings,
    );
}
