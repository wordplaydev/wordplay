// Load .env.local (secrets) + .env (config) before anything reads process.env.
// Side-effect import kept first so it runs ahead of the others. See loadEnv.ts.
import '#util/verify-locales/loadEnv.ts';
import { must } from '#util/nullable.ts';
import { isLanguageCode } from '#locale/LanguageCode.ts';
import { stringToLocale } from '#locale/Locale.ts';
import type LocaleText from '#locale/LocaleText.ts';
import {
    getLocaleLanguage,
    getLocaleRegions,
    getLocaleScript,
    isRevised,
    toLocaleString,
} from '#locale/LocaleText.ts';
import { withoutAnnotations } from '#locale/withoutAnnotations.ts';
import { KeywordIds } from '#parser/Keywords.ts';
import ReservedSymbols from '#parser/ReservedSymbols.ts';
import type LocalePath from '#util/verify-locales/LocalePath.ts';
import {
    LocaleSections,
    getSectionPath,
    writeLocale,
} from '#util/verify-locales/localeFiles.ts';
import {
    DefaultLocale,
    readLocaleText,
    getLocalePath,
    LocaleValidator,
} from '#util/verify-locales/LocaleSchema.ts';
import {
    driftSince,
    getCheckablePathKinds,
    getDriftBase,
    getTutorialSources,
    markStale,
    readJSON,
    staleMarkupElements,
    type StaleEntry,
} from '#util/verify-locales/drift.ts';
import Log, { resolveColor } from '#util/verify-locales/Log.ts';
import {
    getDefaultTutorial,
    getTutorialJSON,
    getTutorialPath,
} from '#util/verify-locales/TutorialSchema.ts';
import {
    describeReport,
    isEmptyReport,
    syncTutorialStructure,
} from '#util/verify-locales/syncTutorialStructure.ts';
import { buildHowToBundle } from '#util/verify-locales/buildHowTos.ts';
import { verifyChangelog } from '#util/verify-locales/verifyChangelog.ts';
import { verifyKits } from '#util/verify-locales/verifyKits.ts';
import { verifyExamples } from '#util/verify-locales/verifyExamples.ts';
import {
    checkGlossaryWordUsage,
    collectLocaleText,
} from '#util/verify-locales/checkGlossaryWords.ts';
import {
    findHomographTerms,
    getLinkUnits,
    linkGlossaryInLocale,
    linkGlossaryInTutorial,
} from '#util/verify-locales/glossaryLinks.ts';
import { verifyHowTo } from '#util/verify-locales/verifyHowTo.ts';
import {
    createUnwrittenLocale,
    getCheckableLocalePairs,
    verifyLocale,
} from '#util/verify-locales/verifyLocale.ts';
import {
    createUnwrittenTutorial,
    verifyTutorial,
} from '#util/verify-locales/verifyTutorial.ts';
import { findUnusedKeys } from '#util/verify-locales/findUnusedKeys.ts';
import findUntaggedStrings from '#util/verify-locales/findUntaggedStrings.ts';
import getTranslator from '#util/verify-locales/getTranslator.ts';
import type Translator from '#util/verify-locales/Translator.ts';
import {
    describeUsage,
    UsageLineMarker,
} from '#util/verify-locales/Translator.ts';
import type Tutorial from '../../tutorial/Tutorial';
import { TutorialModes, type TutorialMode } from '../../tutorial/TutorialMode';
import fs from 'fs';
import os from 'os';
import path from 'path';
import generateEmojisForLocale from '#util/verify-locales/generateEmojis.ts';
import type { NameTranslator } from '#util/verify-locales/scriptVariantNames.ts';
import generateChoosePrompts from '#util/verify-locales/generateChoosePrompts.ts';
import generateNameIndex from '#util/verify-locales/generateNameIndex.ts';
import generateManifests from '#util/verify-locales/generateManifests.ts';
import verifyDateTimes from '#util/verify-locales/verifyDateTimes.ts';
import writeFormatted from '#util/verify-locales/writeFormatted.ts';
import {
    localePrefixMatches,
    parseCategorySelection,
    parsePositionals,
    stepsFor,
    type Selection,
} from '#util/verify-locales/contentCategories.ts';
import {
    LocaleBeginMarker,
    ShardErrorsMarker,
    ShardOutVariable,
    ShardVariable,
    getJobCount,
    makeOrderedEmitter,
    parseShard,
    runShards,
    shardLocales,
} from '#util/verify-locales/parallelLocales.ts';
import {
    EventsEnvironment,
    eventsRequested,
    type FindingEvent,
} from '#util/verify-locales/events.ts';
import { summaryLines } from '#util/verify-locales/summary.ts';

// We're we asked to translate? Let's see if there was a specific locale we're focusing on.
const TranslationRequested =
    process.argv[2] === 'translate' || process.argv[2] === 'override';
const OverrideMachineTranslations = process.argv[2] === 'override';
const FixRequested = process.argv[2] === 'fix';

/** Tutorial modes in the full translation pipeline (per-locale file creation + machine
 * translation + required by CI). All modes are translated so no tutorial falls back to English
 * in production; a mode here that lacks a per-locale file fails verification, and translate/override
 * creates and fills it. (A mode could be removed here to keep it en-US-only while its English is
 * refined.) */
const TranslatedTutorialModes: TutorialMode[] = [...TutorialModes];

// Make a logger so we can pretty print feedback. `verify` reports every error
// and then exits non-zero at the end of the run (see below) rather than failing
// fast on the first one, so a single run surfaces all problems.
const log = new Log(false);

// Now that we've defined all of the functionality, let's process requests.
const requestedCommand = process.argv[2];
if (
    requestedCommand === undefined ||
    !['fix', 'verify', 'translate', 'override'].includes(requestedCommand)
) {
    log.exit(
        'Please provide either "verify" (check structure, fail on invalid), "fix" (repair structure), "translate" (translate untranslated strings), "override" command (replace existing machine translations)',
    );
}

// If there are problems in the default locale, we can't verify or translate anything.
if (!LocaleValidator(DefaultLocale)) {
    const invalid = log.bad(
        'Default locale is invalid. It needs to be repaired before we can proceed.',
    );
    if (LocaleValidator.errors)
        for (const error of LocaleValidator.errors) {
            if (error.message)
                invalid.bad(`${error.instancePath}: ${error.message}`);
        }
    process.exit(1);
}

// Parse content-category targeting flags (+/-) from the args. Invalid syntax
// exits with a usage message. Only meaningful for translate/override; verify/ci
// pass no flags so the selection is "all" (a no-op).
const selectionResult = parseCategorySelection(process.argv.slice(3));
// log.exit returns `never`, so the error branch types as never → the whole
// expression is Selection (no reliance on flow-narrowing into the closure).
const selection: Selection =
    typeof selectionResult === 'string'
        ? log.exit(selectionResult)
        : selectionResult;

// The locales this run names: every positional that isn't a +/- category flag (so
// `translate -quick zh-CN` and `translate zh-CN -quick` both work). Empty means every
// locale, and only such a run takes the cross-locale steps after the loop below —
// batch.ts's children each name locales, and several of them rewriting one shared
// artifact at once would race.
//
// Several are allowed because the batch's kit phase is a single child covering all of
// its locales: kit writes must be serialized, but that never needed a process each.
const positionals = parsePositionals(process.argv.slice(3));
const FocalLocales: string[] =
    typeof positionals === 'string' ? log.exit(positionals) : positionals;

// A path predicate for the `+locale:<prefix>` scope (empty = all locale strings).
const localePrefixes = selection.localePrefixes();
const localeFilter = (path: LocalePath): boolean =>
    localePrefixes.length === 0 ||
    localePrefixes.some((prefix) =>
        localePrefixMatches(path.toString(), prefix),
    );

// Which steps this run does at all. A `-` flag scopes only translation, so this is
// all-true for a no-flag or `-`-only run; a `+` flag scopes the whole step, so a
// kits-only child doesn't re-verify the locale file, both tutorials, and 75 examples
// the run's other children already did. See `stepsFor` for the per-step reasoning.
const steps = stepsFor(selection);

// A child checking its share of the locales for a parent run (see parallelLocales.ts).
const shardResult = parseShard(process.env[ShardVariable]);
const Shard =
    typeof shardResult === 'string' ? log.exit(shardResult) : shardResult;

// A whole verify or fix run spreads its per-locale loop across processes, since each
// locale's check is independent and the loop was most of the run. Translation has
// batch.ts, and a run naming locales or categories is small enough to stay in one.
const Jobs = getJobCount(process.env.JOBS);
const RunsShards =
    Shard === undefined &&
    (requestedCommand === 'verify' || requestedCommand === 'fix') &&
    process.argv.length === 3 &&
    Jobs > 1;

// The steps after the loop read every locale, so only a run that checked every locale
// takes them: not one naming locales, and not a shard, whose parent does.
const CrossLocaleSteps = FocalLocales.length === 0 && Shard === undefined;

// Creating a locale folder from scratch is inherently about one locale, so that branch
// (and only it) reads these. A multi-locale run never bootstraps.
const NewLocale = FocalLocales.length === 1 ? FocalLocales[0] : null;
const NewLanguage = NewLocale ? getLocaleLanguage(NewLocale) : null;
const NewRegion = NewLocale
    ? (getLocaleRegions(NewLocale).at(0) ?? null)
    : null;
const NewScript = NewLocale ? getLocaleScript(NewLocale) : undefined;

for (const named of FocalLocales) {
    if (getLocaleLanguage(named) === undefined)
        log.exit(
            `"${named}" isn't a valid locale language code. Please provide one to translate.`,
        );
    // Every part of a name must be understood, or a mistyped script or region
    // is dropped and the locale created under a different name than its folder.
    const parsed = stringToLocale(named);
    if (parsed === undefined || toLocaleString(parsed) !== named)
        log.exit(
            `"${named}" has a part that isn't a known script or region code; it would be read as "${parsed ? toLocaleString(parsed) : '?'}".`,
        );
}

if (Shard === undefined)
    log.say(
        TranslationRequested
            ? 'Verifying and translating ' +
                  (FocalLocales.length === 0
                      ? 'all locales'
                      : FocalLocales.join(', '))
            : 'Checking all locale files for problems',
    );

// The translation backend must be chosen explicitly (no silent default), so a
// long run can't quietly use the wrong one. Validate and report it up front.
// One instance serves the whole run — the locale file, both tutorials, and
// every how-to — so its caches (localized examples, loaded locale texts) and
// its usage accounting span everything rather than one call.
let translator: Translator | undefined;
if (TranslationRequested) {
    try {
        translator = getTranslator();
        log.say(`Using the "${translator.id}" translation backend.`);
    } catch (error) {
        log.exit(error instanceof Error ? error.message : String(error));
    }
}

// Go through all of the locale directors and check the locale and tutorial files, repairing and optionally translating them.
const localeFolders = Array.from(
    fs.readdirSync(path.join('static', 'locales'), { withFileTypes: true }),
);

// Verify, repair, and translate a locale */
/** en-US's link units, computed once: every locale is measured against them. */
let englishLinkUnits: { locale: LocaleText; units: string[] } | undefined;
function getEnglishLinkUnits() {
    englishLinkUnits ??= {
        locale: DefaultLocale,
        units: getLinkUnits(
            DefaultLocale,
            TutorialModes.map((mode) => getDefaultTutorial(mode)),
        ),
    };
    return englishLinkUnits;
}

async function handleLocale(
    /** This locale's scope; each unit of work below opens its own under it. */
    localeLog: Log,
    localeText: LocaleText,
    revisedStrings: RevisedString[],
    localeIsNew: boolean,
    globals: Map<string, { locale: string; path: LocalePath }[]>,
    translatedPaths: Set<string>,
): Promise<LocaleText> {
    const locale = toLocaleString(localeText);

    // The locale as this run leaves it: the repairs and glossary links below, when
    // `locale` is in scope, and otherwise exactly what was loaded from disk. Every
    // consumer downstream reads it as prompt and name context, not as "the result of
    // this run", and each already tolerates a pre-repair locale — that is what a first
    // run hands them.
    let linkedLocale: LocaleText = localeText;

    // Glossary terms whose word here is an everyday word, which the first-use
    // linker below must leave alone; see `findHomographTerms`.
    const homographs = findHomographTerms(
        getEnglishLinkUnits().locale,
        getEnglishLinkUnits().units,
        localeText,
        getLinkUnits(
            localeText,
            TutorialModes.flatMap(
                (mode) => getTutorialJSON(new Log(false), locale, mode) ?? [],
            ),
        ),
    );
    for (const [id, { word, locale: here, english }] of homographs)
        localeLog
            .check('glossary-words')
            .warning(
                `The glossary word for "${id}" (${word}) appears in ${here} docs and scenes, against ${english} in en-US, so it is probably an everyday word here; it isn't linked automatically. Choose a word only the term means.`,
            );
    const suppressed = new Set(homographs.keys());

    if (steps.locale) {
        // Validate, repair, and translate the locale file.
        const localeFileLog = localeLog.scope('Locale file');
        // Which paragraphs of each markup array changed in English since this
        // branch left main (or since the last commit, on main), so a
        // re-translation buys only those. Worked out here rather than in the
        // drift step because a parallel run's children each translate one
        // locale and never run that step.
        const translatingLocale =
            TranslationRequested && selection.isIncluded('locale');
        const staleParagraphs =
            translatingLocale && sourceLocaleText !== undefined
                ? staleMarkupElements(
                      getDriftBase() ?? 'HEAD',
                      LocaleSections.map(
                          (section) =>
                              [
                                  getSectionPath(SourceLocale, section),
                                  getSectionPath(locale, section),
                              ] as const,
                      ),
                      getCheckablePathKinds(sourceLocaleText),
                  )
                : undefined;
        const [revisedLocale, localeChanged] = await verifyLocale(
            localeFileLog,
            locale,
            localeText,
            FixRequested,
            // Verification always runs; translate only if `locale` is in scope.
            TranslationRequested && selection.isIncluded('locale'),
            OverrideMachineTranslations,
            revisedStrings,
            globals,
            translatedPaths,
            localeFilter,
            translator,
            // Persist progress partway through translation. A new locale is over an
            // hour of paid work that used to reach disk only at the end, so a killed
            // run lost all of it; a checkpointed string carries `$~` and is skipped
            // on the next run, so what landed stays bought.
            async (partial) => {
                if (await writeLocale(localeFileLog, locale, partial))
                    localeFileLog.good('Saved progress');
            },
            staleParagraphs === undefined
                ? undefined
                : (path) => staleParagraphs.get(path.toString()),
        );

        // Introduce a glossary word the first time a doc uses it (#960), on the same
        // terms as the tutorial below: deterministic, per locale, and free of
        // re-translation. A concept's doc is what the annotations panel quotes when
        // the caret is on a node, so this is what carries the definitions into the
        // editor's inspector.
        let localeLinked = false;
        linkedLocale = revisedLocale;
        {
            const { locale: linked, changes } = linkGlossaryInLocale(
                revisedLocale,
                suppressed,
            );
            if (changes.length > 0) {
                if (FixRequested || TranslationRequested) {
                    linkedLocale = linked;
                    localeLinked = true;
                    localeFileLog.good(
                        `Linked ${changes.reduce((sum, change) => sum + change.ids.length, 0)} glossary term(s) at first use`,
                    );
                } else
                    for (const change of changes)
                        localeFileLog.warning(
                            `${change.where} uses ${change.ids.map((id) => `"${id}"`).join(', ')} without linking it; run locales-fix to introduce it there`,
                        );
            }
        }

        // If the locale was revised, write the results (Prettier-formatted).
        if (localeChanged || localeIsNew || localeLinked) {
            localeFileLog.good('Saved repairs');
            await writeLocale(localeFileLog, locale, linkedLocale);
        }
    }

    // Each mode's tutorial, kept so the glossary-usage check below can look for a
    // term's word in the lessons as well as the locale file.
    const localeTutorials: Tutorial[] = [];

    // Verify (and, for translate-enabled modes, optionally translate) each tutorial mode's file.
    for (const mode of TutorialModes) {
        // The quick tutorial is its own category; every other mode is `tutorial`.
        const category = mode === 'quick' ? 'quick' : 'tutorial';
        if (!(category === 'quick' ? steps.quick : steps.tutorial)) continue;

        const modeLog = localeLog.scope(`${mode} tutorial`).check('tutorial');

        // Modes not in the translation pipeline are still verified, but never created or translated
        // for non-en-US locales (see TranslatedTutorialModes).
        const modeTranslates = TranslatedTutorialModes.includes(mode);

        // See if there's a tutorial for this mode.
        let currentTutorial = getTutorialJSON(modeLog, locale, mode);

        // Remember whether we created one so we can write it below.
        let tutorialIsNew = false;
        // Set when something before verifyTutorial already changed the file (the structure sync).
        let tutorialChanged = false;

        // Validate, repair, and optionally translate the tutorial file.
        if (currentTutorial === undefined) {
            // A mode not yet in the translation pipeline is intentionally en-US-only for now, so
            // don't warn about or create per-locale files for it.
            if (modeTranslates) {
                // No translation requested? Just warn.
                if (!TranslationRequested)
                    modeLog.bad(`This locale doesn't have a tutorial file.`);
                // If a translation was requested and it was a valid langauge and region,
                // copy the default tutorial, mark all of its text unwritten, and then translate it.
                // The locale file is the authority on its own language and regions;
                // `FocalLocales.length > 0` is what preserves today's semantics — a
                // run that named no locale has never created tutorial files, and
                // dropping the term would start machine-translating one for every
                // locale that lacks it.
                else if (
                    FocalLocales.length > 0 &&
                    localeText.language &&
                    localeText.regions.at(0)
                ) {
                    modeLog.pending(
                        'Creating a new tutorial for this locale based on en-US',
                    );
                    currentTutorial = createUnwrittenTutorial(mode);
                    currentTutorial.regions = localeText.regions;
                    currentTutorial.language = localeText.language;
                    if (localeText.script)
                        currentTutorial.script = localeText.script;
                    tutorialIsNew = true;
                }
            }
        }

        const targets =
            mode === 'quick'
                ? selection.quickTargets()
                : selection.tutorialTargets();

        // Align this locale's tutorial to en-US's structure before verifying it. Everything that
        // reads a tutorial across locales indexes it positionally, and nothing else checks that two
        // locales agree on what is at a given index — which is how en-US's "Patterns" scene went
        // 28 locales unnoticed. Report-only under verify, applied under fix/translate, matching the
        // `repair` convention verifyTutorial already follows.
        if (currentTutorial && locale !== SourceLocale && !tutorialIsNew) {
            const { tutorial: synced, report } = syncTutorialStructure(
                getDefaultTutorial(mode),
                currentTutorial,
                // Propagating `$!` is a repair, not a translation: it records that en-US's meaning
                // moved so a later translate run knows to redo that string. Doing it only on
                // translate runs would mean an author who revises a line and runs `locales-fix`
                // leaves no trace of it anywhere, which is the gap that made `$!` a no-op for
                // tutorials in the first place.
                { propagateRevised: FixRequested || TranslationRequested },
            );
            if (!isEmptyReport(report)) {
                for (const line of describeReport(report))
                    modeLog.warning(line);
                if (FixRequested || TranslationRequested) {
                    currentTutorial = synced;
                    // The write below fires on `currentTutorial` differing from what verifyTutorial
                    // returns, which can't see a change made before it ran.
                    tutorialChanged = true;
                }
            }
        }

        // If there is a tutorial file, verify it, and optionally translate it.
        if (currentTutorial) {
            const revisedTutorial = await verifyTutorial(
                modeLog,
                linkedLocale,
                currentTutorial,
                // Verification always runs; only translate-enabled modes that are in scope are
                // machine-translated — and never the source locale, whose tutorial is the
                // hand-written original. Without that last guard, a `$!` mark on an en-US line
                // (which `queuedForTranslation` honors) would send the English to the translator
                // and overwrite it with `$~`-marked output. Mirrors verifyLocale's own guard.
                TranslationRequested &&
                    modeTranslates &&
                    locale !== SourceLocale &&
                    selection.isIncluded(category),
                OverrideMachineTranslations,
                // Only mutate the tutorial file in fix/translate runs; verify reports.
                FixRequested || TranslationRequested,
                targets,
                mode,
                translator,
                async (partial) => {
                    if (
                        await writeFormatted(
                            getTutorialPath(locale, mode),
                            JSON.stringify(partial, null, 4),
                        )
                    )
                        modeLog.good('Saved progress');
                },
            );

            // Introduce a glossary word the first time a scene uses it (#960).
            // Deterministic and per locale — each locale's own words and forms
            // — so a link costs nothing and marks nothing for re-translation.
            let linkedTutorial = revisedTutorial;
            if (revisedTutorial) {
                const { tutorial: linked, changes } = linkGlossaryInTutorial(
                    revisedTutorial,
                    linkedLocale,
                    suppressed,
                );
                if (changes.length > 0) {
                    if (FixRequested || TranslationRequested) {
                        linkedTutorial = linked;
                        modeLog.good(
                            `Linked ${changes.reduce((sum, change) => sum + change.ids.length, 0)} glossary term(s) at first use`,
                        );
                    } else
                        for (const change of changes)
                            modeLog.warning(
                                `${change.where} uses ${change.ids.map((id) => `"${id}"`).join(', ')} without linking it; run locales-fix to introduce it there`,
                            );
                }
            }

            // If the tutorial was revised, write the results (Prettier-formatted).
            if (
                tutorialIsNew ||
                tutorialChanged ||
                (linkedTutorial &&
                    JSON.stringify(currentTutorial) !==
                        JSON.stringify(linkedTutorial))
            ) {
                modeLog.good('Wrote revised tutorial');
                await writeFormatted(
                    getTutorialPath(locale, mode),
                    JSON.stringify(linkedTutorial, null, 4),
                );
            }

            if (linkedTutorial) localeTutorials.push(linkedTutorial);
        }
    }

    // A glossary word this locale's own text never uses is a definition no reader
    // can reach, since a `@term` only explains a word where the word is written.
    // Here rather than in `verifyLocale`, which has only the locale file: a term
    // is used in the lessons as much as in the documentation.
    if (locale !== SourceLocale && steps.glossaryUsage)
        checkGlossaryWordUsage(
            localeLog.scope('Glossary').check('glossary-words'),
            DefaultLocale,
            linkedLocale,
            collectLocaleText(linkedLocale, localeTutorials),
            collectLocaleText(
                DefaultLocale,
                TutorialModes.map((mode) => getDefaultTutorial(mode)),
            ),
        );

    // Verify and optionally translate how-to content (translate only if `howto`
    // is in scope, narrowed to any +howto:<id> targets).
    if (steps.howto)
        await verifyHowTo(
            localeLog.scope('How-tos').check('howto'),
            locale,
            localeText.language,
            localeText.regions,
            TranslationRequested && selection.isIncluded('howto'),
            OverrideMachineTranslations,
            selection.howtoIds(),
            translator,
            // The revised locale, not the one loaded at startup: how-tos retarget
            // example references against names this run may have just translated.
            linkedLocale,
            FixRequested || TranslationRequested,
        );

    // Regenerate the per-locale how-to bundle the runtime loads. Only fix/translate
    // runs write it; verify reports a stale bundle instead of rewriting it.
    if (steps.howto)
        await buildHowToBundle(
            localeLog.scope('How-to bundle').check('artifacts'),
            locale,
            FixRequested || TranslationRequested,
            localeText,
        );

    // Verify and optionally translate the gallery examples (#1310). Opt-in per
    // locale — only locales with a static/examples/<locale>/ directory
    // participate, and an explicit `+example` flag opts one in — so a bare
    // translate run doesn't silently buy 75 files for every draft locale.
    if (steps.example)
        await verifyExamples(
            localeLog.scope('Examples').check('example'),
            locale,
            localeText.language,
            localeText.regions,
            TranslationRequested && selection.isIncluded('example'),
            OverrideMachineTranslations,
            selection.exampleIds(),
            translator,
            // The revised locale: examples retarget names this run may have just
            // translated, the same reason how-tos take it.
            linkedLocale,
            FixRequested || TranslationRequested,
            selection.isExplicitlyIncluded('example'),
        );

    // The kits Wordplay ships with (#8). Unlike an example, a kit is localized *in
    // place* — every language lives in the one source, because a kit is referenced by
    // name from other people's programs.
    if (steps.kit)
        await verifyKits(
            localeLog.scope('Kits').check('kit'),
            locale,
            localeText.language,
            localeText.regions,
            TranslationRequested && selection.isIncluded('kit'),
            selection.kitIds(),
            translator,
            linkedLocale,
            FixRequested || TranslationRequested,
            OverrideMachineTranslations,
        );

    // Verify and optionally translate the changelog entries the updates page
    // renders (#1164). Translations are keyed by a hash of each entry's English,
    // so a run pays only for entries it has never seen — which is what makes a
    // page that grows by a few bullets a day affordable to keep in 29 languages.
    if (steps.changelog)
        await verifyChangelog(
            localeLog.scope('Updates').check('changelog'),
            locale,
            localeText.language,
            localeText.regions,
            TranslationRequested && selection.isIncluded('changelog'),
            OverrideMachineTranslations,
            selection.changelogVersions(),
            translator,
            // The revised locale, for the same reason how-tos take it: the system
            // prompt carries this locale's own conventions and glossary.
            linkedLocale,
            FixRequested || TranslationRequested,
        );

    // Generate this locale's emoji translations as part of a translate/override
    // run, so a new/updated locale gets its `{locale}-emojis.json` without a
    // separate `npm run locales-emojis`. Best-effort: it does network I/O (CLDR),
    // so a failure is logged and the run continues rather than aborting.
    if (TranslationRequested && selection.isIncluded('emoji'))
        await generateEmojis(
            localeLog.scope('Emoji'),
            locale,
            nameTranslatorFor(localeLog, locale, linkedLocale),
        );

    // Verify this locale's date/time formatting data (generated from a pinned
    // CLDR JSON release; see generateDateTimes.ts). Runs in every mode so CI
    // catches missing, malformed, stale, or core-desynced data; fix runs and
    // translate/override runs (when `datetimes` is in scope) repair problems by
    // regenerating, which is deterministic and so always safe.
    if (steps.datetimes)
        await verifyDateTimes(
            localeLog.scope('Date/time').check('datetimes'),
            locale,
            FixRequested ||
                (TranslationRequested && selection.isIncluded('datetimes')),
            TranslationRequested && selection.isIncluded('datetimes')
                ? nameTranslatorFor(localeLog, locale, linkedLocale)
                : undefined,
        );

    // Hand the revision back so the caller can keep its in-memory locale set
    // current: the artifact generators after the locale loop (names.json, choose
    // prompts, manifests) read that set, and building them from pre-repair text
    // left name-changing repairs out of the artifacts until a second run.
    return linkedLocale;
}

/** Generate this locale's emoji translations in-process. Best-effort — it does
 *  network I/O (CLDR), so a failure is logged and the run continues rather than
 *  aborting a translation run. */
async function generateEmojis(
    log: Log,
    locale: string,
    translate: NameTranslator | undefined,
): Promise<void> {
    log.pending('Generating emoji translations');
    try {
        const { used, matched, total } = await generateEmojisForLocale(
            locale,
            translate,
            NameSample,
        );
        // Success and failure are the two outcomes of the pending line above,
        // so they're siblings of each other, not of it.
        log.good(
            `${matched}/${total} from CLDR ${used.join('+') || 'en (fallback)'}.`,
        );
    } catch (error) {
        log.warning(
            `Generation failed (${error}); keeping any existing emojis. Re-run "npm run locales-emojis" later.`,
        );
    }
}

/** At most this many CLDR names bought per run for a script-variant locale
 *  (`WORDPLAY_NAMES_SAMPLE=50`), so emoji names can be sampled before ~3,000
 *  are paid for. Unset buys them all. */
const NameSample = Number.isInteger(Number(process.env.WORDPLAY_NAMES_SAMPLE))
    ? Number(process.env.WORDPLAY_NAMES_SAMPLE)
    : undefined;

/** Translates English CLDR names into a locale CLDR has no names for (#1457):
 *  emoji names and keywords, months, eras. Undefined without a translator,
 *  which leaves those names as they are. */
function nameTranslatorFor(
    log: Log,
    locale: string,
    localeText: LocaleText,
): NameTranslator | undefined {
    const backend = translator;
    if (backend === undefined) return undefined;
    return async (names) =>
        backend.translate(
            log,
            names,
            'en-US',
            await backend.getTargetLocale(
                localeText.language,
                localeText.regions,
                getLocaleScript(locale),
            ),
            localeText,
            { examples: false },
        );
}

// Build a database of all locales
const textByLocale: Record<string, LocaleText> = {};
for (const file of localeFolders) {
    if (
        file.isDirectory() &&
        (FocalLocales.length === 0 || FocalLocales.includes(file.name))
    ) {
        const locale = file.name;

        // Get the currrent locale file in this directory.
        let localeText = readLocaleText(log, locale);
        if (localeText === undefined) {
            // Not verifying specific locales? Warn.
            if (FocalLocales.length === 0) {
                // Exit non-zero: this reported an error and then exited 0, so a
                // missing locale passed CI silently.
                log.bad(
                    `Couldn't find locale ${locale}. Can't validate it, or it's tutorial.`,
                );
                process.exit(1);
            }
        } else {
            textByLocale[locale] = localeText;
        }
    }
}

const allLocaleText = Object.values(textByLocale);

if (Shard === undefined)
    log.good(
        `Found ${allLocaleText.length} locales: ${Object.keys(textByLocale).join(', ')}.`,
    );

// Compute globals across all locales
const globals = new Map<string, { locale: string; path: LocalePath }[]>();
export type RevisedString = { path: LocalePath; locale: string; text: string };
let revisedStrings: RevisedString[] = [];

for (const localeText of allLocaleText) {
    for (const path of getCheckableLocalePairs(localeText)) {
        if (path.isGlobalName()) {
            const key = path.resolve(localeText);
            const names = (key ? (Array.isArray(key) ? key : [key]) : []).map(
                (name) => withoutAnnotations(name),
            );
            for (const name of names) {
                const claims = globals.get(name) ?? [];
                globals.set(name, claims);
                claims.push({ locale: toLocaleString(localeText), path });
            }
        }
    }
}

// The en-US source, which carries the `$!` Revised markers. A focal-locale run
// loads only that one locale (this is how batch.ts spawns each child), so
// scanning the loaded locales for the source would find nothing, leaving
// `revisedStrings` empty — and a sibling whose own strings are all `$~` then
// has nothing to translate, so the whole parallel run silently did nothing.
// Load the source directly instead of relying on it being in this run's set.
const SourceLocale = toLocaleString(DefaultLocale);
const sourceLocaleText: LocaleText | undefined =
    textByLocale[SourceLocale] ?? readLocaleText(log, SourceLocale);

// Only en-US `$!` Revised markers propagate across all locales (a source revision should
// re-translate every sibling). A `$!` on a *translated* locale string is locale-specific —
// it re-translates just that string (via shouldStringBeMachineTranslated), not the path
// everywhere — so it isn't collected here.
if (sourceLocaleText !== undefined) {
    for (const path of getCheckableLocalePairs(sourceLocaleText)) {
        const value = path.resolve(sourceLocaleText);
        const revised = (
            value === undefined
                ? []
                : typeof value === 'string'
                  ? [value]
                  : value
        ).find((v) => isRevised(v));
        if (revised)
            revisedStrings.push({
                path,
                locale: SourceLocale,
                text: revised,
            });
    }
}

// Paths whose translation actually landed for at least one sibling this run.
// After the loop we strip the `$!` Revised marker from the en-US source at
// these paths so a future run doesn't redundantly re-translate them.
const translatedPaths = new Set<string>();

// Go through each locale, or the specific ones of interest, and verify, repair, and optionally translate it.
// Keep the revised text, so the artifact generators below build from what was just written.
//
// One locale's exception must not cost the rest: a run can be an hour and a half of paid
// work, and the batch's kit phase is now a single child covering every locale, so
// aborting here would take down what it hasn't reached yet. Reported and then continued;
// the error count below still makes the run exit non-zero.
/** Errors the shard children reported, which the parent's own log never saw. */
let shardErrors = 0;
/** What the shard children found, for the summary; see events.ts. */
const shardFindings: FindingEvent[] = [];

/** Check one locale, keeping its revision for the artifact steps after the loop. */
async function checkLocale(index: number, localeText: LocaleText) {
    const localeLog = log.scope(`Checking ${toLocaleString(localeText)}`);
    log.setLocale(toLocaleString(localeText));
    try {
        allLocaleText[index] = await handleLocale(
            localeLog,
            localeText,
            revisedStrings,
            false,
            globals,
            translatedPaths,
        );
    } catch (error) {
        localeLog.bad(
            `Failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
    }
    log.setLocale(undefined);
}

if (RunsShards) {
    // Each child hands back the locales it checked as files, so the steps after the
    // loop build from the text as this run left it — repaired, under `fix`.
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wordplay-locales-'));
    const order = allLocaleText.map((text) => toLocaleString(text));
    const emitter = makeOrderedEmitter(order, (line) =>
        process.stdout.write(line + '\n'),
    );
    const color = resolveColor();
    const results = await runShards(
        requestedCommand,
        Math.min(Jobs, allLocaleText.length),
        {
            ...process.env,
            [ShardOutVariable]: out,
            // A child's stdout is a pipe, so it can't decide for itself.
            ...(color ? { FORCE_COLOR: '1' } : { NO_COLOR: '1' }),
            // Findings come back as events, so this parent can summarize them.
            [EventsEnvironment]: '1',
        },
        emitter,
        (event) => {
            if (event.type === 'finding') shardFindings.push(event);
            // Passed on, so whatever started this run sees them too.
            else log.event(event);
        },
    );
    for (const finding of shardFindings) log.event(finding);
    const missing = emitter.drain();
    for (const [index, result] of results.entries()) {
        shardErrors += result.errors;
        for (const line of result.stray) console.log(line);
        // Under verify a child exits 1 when it found problems, which it counted;
        // exiting non-zero with nothing counted means it crashed.
        if (result.code !== 0 && result.errors === 0)
            log.bad(
                `Locale checks ${index + 1} of ${results.length} exited ${result.code} without reporting why.`,
            );
    }
    for (const [index, locale] of order.entries()) {
        const file = path.join(out, `${locale}.json`);
        const text = readJSON<LocaleText>(file);
        if (text === undefined) {
            if (!missing.includes(locale))
                log.bad(`${locale} was checked but its result is missing.`);
        } else allLocaleText[index] = text;
    }
    if (missing.length > 0)
        log.bad(`These locales were never checked: ${missing.join(', ')}.`);
    fs.rmSync(out, { recursive: true, force: true });
} else if (Shard !== undefined) {
    const out = process.env[ShardOutVariable];
    for (const [index, localeText] of shardLocales(
        [...allLocaleText.entries()],
        Shard,
    )) {
        const locale = toLocaleString(localeText);
        console.log(LocaleBeginMarker + locale);
        await checkLocale(index, localeText);
        if (out !== undefined)
            fs.writeFileSync(
                path.join(out, `${locale}.json`),
                JSON.stringify(allLocaleText[index]),
            );
    }
    console.log(ShardErrorsMarker + log.errorCount);
} else
    for (const [index, localeText] of allLocaleText.entries())
        await checkLocale(index, localeText);

// If we translated successfully, drop the `$!` markers from the en-US source
// at paths that were actually re-translated. The marker's job is "tell the
// translator to redo this on the next run"; once redone, leaving it behind
// means the next run would needlessly re-translate the same strings (and
// the verifier would warn forever about stale "potentially out of date"
// entries). Paths whose translation failed in every sibling stay marked so
// the user can re-run later.
//
// Only a full run does this. A focal-locale run is how batch.ts spawns each of
// its children, and they run concurrently — several of them rewriting this one
// shared file at once would race. The markers stay put; clear them after the
// batch by running the verifier and confirming every locale is clean.
// No `steps` term needed: `translatedPaths` is only populated by `verifyLocale`, so a
// run that narrowed `locale` out has an empty set and this branch can't fire.
if (TranslationRequested && CrossLocaleSteps && translatedPaths.size > 0) {
    const enUSLocale = 'en-US';
    const enUSText = must(readLocaleText(log, enUSLocale), 'the en-US locale');
    let stripped = 0;
    for (const revisedString of revisedStrings) {
        if (revisedString.locale !== enUSLocale) continue;
        if (!translatedPaths.has(revisedString.path.toString())) continue;
        const value = revisedString.path.resolve(enUSText);
        if (typeof value === 'string') {
            if (value.startsWith('$!')) {
                revisedString.path.repair(enUSText, value.slice('$!'.length));
                stripped++;
            }
        } else if (Array.isArray(value)) {
            const updated = value.map((entry) =>
                typeof entry === 'string' && entry.startsWith('$!')
                    ? entry.slice('$!'.length)
                    : entry,
            );
            if (updated.some((entry, i) => entry !== value[i])) {
                revisedString.path.repair(enUSText, updated);
                stripped++;
            }
        }
    }
    if (stripped > 0) {
        await writeLocale(log, enUSLocale, enUSText);
        log.good(
            `Cleared "$!" Revised markers from ${stripped} en-US strings whose translations propagated to sibling locales.`,
        );
    }
} else if (
    TranslationRequested &&
    FocalLocales.length > 0 &&
    revisedStrings.length > 0
) {
    log.say(
        `Translated ${revisedStrings.length} revised en-US string(s) into ${FocalLocales.join(', ')}. Their "$!" markers stay in en-US until every locale is done; clear them once "npm run locales" is clean.`,
    );
}

// Translations left behind by an en-US rewording this branch made (#1144). This is
// the cheap half of drift detection — two blob reads per file against the branch
// point, about a second — so it can run on every verify, including the watch-mode
// one, instead of waiting for CI. The full history census stays in
// `npm run locales-drift`, which is far too slow to run on every save.
if (CrossLocaleSteps && steps.drift) {
    const base = getDriftBase();
    if (base !== undefined && sourceLocaleText !== undefined) {
        const driftLog = log.scope('Drift from en-US').check('drift');
        const localeKinds = getCheckablePathKinds(sourceLocaleText);
        // Every tutorial mode, each with its own kinds map: the two tutorials
        // are different documents whose path ids collide, so one merged map
        // would resolve a path against the wrong file.
        const tutorials = getTutorialSources();

        /** The en-US source, the locale's file, and the matching kinds map. */
        const filesFor = (locale: string) => [
            ...LocaleSections.map(
                (section) =>
                    [
                        getSectionPath(SourceLocale, section),
                        getSectionPath(locale, section),
                        localeKinds,
                    ] as const,
            ),
            ...tutorials.map(
                ({ mode, kinds }) =>
                    [
                        getTutorialPath(SourceLocale, mode),
                        getTutorialPath(locale, mode),
                        kinds,
                    ] as const,
            ),
        ];

        const behind: StaleEntry[] = [];
        for (const localeText of allLocaleText) {
            const locale = toLocaleString(localeText);
            if (locale === SourceLocale) continue;
            for (const [source, target, kinds] of filesFor(locale))
                behind.push(...driftSince(base, source, target, locale, kinds));
        }
        const queueable = behind.filter((entry) => entry.kind !== 'name');
        if (queueable.length > 0) {
            if (FixRequested || TranslationRequested) {
                // Mark here so the ordinary repair step queues the work and the
                // translate step that follows fixes it, rather than drift
                // waiting on someone remembering to run a separate command.
                let marked = 0;
                for (const localeText of allLocaleText) {
                    const locale = toLocaleString(localeText);
                    if (locale === SourceLocale) continue;
                    for (const [, file, kinds] of filesFor(locale)) {
                        const entries = queueable.filter(
                            (entry) =>
                                entry.locale === locale && entry.file === file,
                        );
                        if (entries.length === 0) continue;
                        const text = readJSON(file);
                        if (text === undefined) continue;
                        const count = markStale(entries, kinds, text);
                        if (count === 0) continue;
                        await writeFormatted(
                            file,
                            JSON.stringify(text, null, 4),
                        );
                        marked += count;
                    }
                }
                if (marked > 0)
                    driftLog.good(
                        `Marked ${marked} translation(s) "$!" whose en-US source this branch reworded; they will be re-translated.`,
                    );
            } else
                driftLog.warning(
                    `${queueable.length} translation(s) are behind en-US strings this branch reworded. Run "npm run locales-fix" to queue them.`,
                );
        }
    }
}

// Build the word → locale index the languages dialog uses to find languages a project needs
// but doesn't declare (#1246). It reads every locale's basis, so it can only be built on a
// full run; a focal run leaves the committed artifact alone.
if (CrossLocaleSteps && steps.artifacts) {
    await generateNameIndex(
        log.scope('Language name index').check('artifacts'),
        allLocaleText,
        FixRequested || TranslationRequested,
    );
}

// Lift each locale's "choose a language" phrase into a bundled table, so the first-run
// prompt can greet a visitor in their own language without fetching every locale (#1256).
if (CrossLocaleSteps && steps.artifacts) {
    await generateChoosePrompts(
        log.scope('Language prompts').check('artifacts'),
        allLocaleText,
        FixRequested || TranslationRequested,
    );
}

// Build one web app manifest per locale, so an installed Wordplay is named and
// described in the language it was installed from (#564).
if (CrossLocaleSteps && steps.artifacts) {
    await generateManifests(
        log.scope('App manifests').check('artifacts'),
        allLocaleText,
        FixRequested || TranslationRequested,
    );
}

// Surface locale keys that no static accessor in `src/` references. These are
// only candidates — see ALWAYS_USED_PREFIXES in findUnusedKeys.ts for sections
// excluded because they're read via runtime-computed keys. Warning, not bad:
// false positives here would delete real translations if treated as errors.
if (CrossLocaleSteps && steps.artifacts) {
    const unused = findUnusedKeys(DefaultLocale, 'src');
    if (unused.length > 0) {
        log.warning(
            `${unused.length} locale keys appear unused (no static accessor found): ${unused
                .map((p) => p.toString())
                .join(', ')}`,
        );
    } else log.good('No unused locale keys detected.');
}

// Every user-visible string field must declare a format tag ([plain]/[formatted]/
// [name]/[emotion]) in its locale type, or it's invisible to the localization
// editor and translators. This is a type-level (schema) property, so check once.
if (CrossLocaleSteps && steps.artifacts) {
    const untagged = findUntaggedStrings(DefaultLocale);
    if (untagged.length > 0) {
        log.bad(
            `${untagged.length} user-visible string field(s) are missing a format tag ([plain]/[formatted]/[name]/[emotion]) and are invisible to translators. Add a tag to each in its locale type declaration:\n${untagged.join('\n')}`,
        );
    } else log.good('All user-visible string fields have a format tag.');
}

// Verify keyword integrity: each localized keyword must be a single token (no spaces or hyphens) and
// not collide with a reserved symbol, so it can be tokenized as one keyword. Warning, not error:
// render-only display tolerates multi-word seeds, and machine-translated seeds are reviewed before a
// locale's keywords ship. Coverage (every keyword present) is already enforced by the schema.
if (Shard === undefined) {
    const keywordIssues: string[] = [];
    for (const [locale, localeText] of Object.entries(textByLocale)) {
        const block = localeText.keyword;
        if (block === undefined) continue;
        for (const id of KeywordIds) {
            const raw = block[id];
            if (typeof raw !== 'string') continue;
            const value = withoutAnnotations(raw).trim();
            if (value.length === 0) continue; // Unwritten; coverage enforced by schema.
            if (/[\s-]/.test(value))
                keywordIssues.push(
                    `${locale}.keyword.${id} ("${value}") is not a single token`,
                );
            else if (ReservedSymbols.includes(value))
                keywordIssues.push(
                    `${locale}.keyword.${id} ("${value}") collides with a reserved symbol`,
                );
        }
    }
    if (keywordIssues.length > 0)
        log.warning(
            `${keywordIssues.length} keyword(s) to review (must be a single, hyphen-free, non-reserved token): ${keywordIssues.join('; ')}`,
        );
    else log.good('All keywords are single, hyphen-free tokens.');
}

// If the user asked for a specific locale that has no locale file yet, create one.
//
// The test is the file, not the folder: the folder is created here before any
// translating happens, so a run killed before its first save left an empty folder
// behind — which made this branch skip, while the loop above quietly ignores a
// folder whose JSON won't load when a focal locale is set. The same command that
// started the work became a silent no-op that reported zero locales and exited 0.
if (
    NewLocale &&
    NewRegion &&
    // A run that narrowed `locale` out writes no locale file, so creating the folder
    // would leave exactly the empty-folder state that once made this branch skip.
    steps.locale &&
    !fs.existsSync(getLocalePath(NewLocale))
) {
    const newLocaleLog = log.scope(
        'Creating a new locale folder for ' + NewLocale,
    );
    fs.mkdirSync(path.join('static', 'locales', NewLocale), {
        recursive: true,
    });

    newLocaleLog.good('No locale found, creating one based on English.');
    const language =
        typeof NewLanguage === 'string' && isLanguageCode(NewLanguage)
            ? NewLanguage
            : undefined;
    if (language === undefined)
        log.exit(`${NewLanguage} is not a language code`);
    let localeText = createUnwrittenLocale();
    localeText.language = must(language, 'a language code');
    localeText.regions = [NewRegion];
    // A locale written in a script other than its language's (`ur-Latn-PK`)
    // carries it, or it would be named, translated and laid out as `ur-PK`.
    if (NewScript) {
        // Beside the language and regions it qualifies, not appended at the end.
        const { $schema, language: code, regions, ...rest } = localeText;
        localeText = {
            $schema,
            language: code,
            regions,
            script: NewScript,
            ...rest,
        };
    }
    localeText['$schema'] = '../../schemas/LocaleText.json';

    log.setLocale(toLocaleString(localeText));
    await handleLocale(
        newLocaleLog,
        localeText,
        revisedStrings,
        true,
        globals,
        translatedPaths,
    );
    log.setLocale(undefined);
}

// Report what the run consumed and roughly cost, so a change in the pipeline's
// efficiency is visible from one run to the next. The machine-readable line at
// the end is for batch.ts, which sums it across its per-locale children — it
// bypasses Log on purpose so its format is stable regardless of log styling.
if (translator?.getUsage !== undefined) {
    const usage = translator.getUsage();
    if (usage.length > 0) {
        const usageLog = log.scope('API usage');
        for (const entry of usage) usageLog.say(describeUsage(entry));
        const known = usage.filter((entry) => entry.cost !== undefined);
        if (known.length > 0)
            usageLog.say(
                `Estimated cost: $${known.reduce((sum, entry) => sum + (entry.cost ?? 0), 0).toFixed(2)}`,
            );
        console.log(`${UsageLineMarker}${JSON.stringify(usage)}`);
    }
}

// What the run found, grouped by check, and what to run next. A shard child or a run
// another process started leaves this to its parent, which sees every child's findings.
if (Shard === undefined && !eventsRequested())
    for (const line of summaryLines([...log.findings, ...shardFindings], {
        locales: Math.max(1, allLocaleText.length),
        fixing: FixRequested || TranslationRequested,
        width: process.stdout.columns || 100,
    }))
        log.print(line.kind, line.text, line.depth);

// Exit non-zero if any errors were reported, so `verify` fails the run
// (reporting every error first, rather than bailing on the first one).
// `fix` mutates files and isn't a pass/fail gate, so don't fail it.
// Set the code rather than calling process.exit, which can truncate a pending
// write when stdout is a pipe — as it is for every batch.ts child.
if (!FixRequested && log.errorCount + shardErrors > 0) process.exitCode = 1;
