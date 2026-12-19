/**
 * Every check the verifier runs, in words. A report is tagged with its check
 * (`log.check('link-targets')`), so the end-of-run summary can group findings,
 * say how each is fixed, and point at `npm run l10n -- explain <check>`.
 * Pure data, imported by Log.ts, so it imports nothing.
 */

/** How a check's findings are fixed. */
export type FixKind =
    /** `npm run l10n -- fix` repairs it, for free. */
    | 'free'
    /** `fix` queues it, and a (paid) translation run redoes it. */
    | 'translate'
    /** A person has to decide; nothing repairs it automatically. */
    | 'person'
    /** Informational: worth knowing, nothing has to be done. */
    | 'none';

export type CheckInfo = {
    title: string;
    /** Why the check exists: what goes wrong for a reader if it is ignored. */
    why: string;
    fix: FixKind;
    /** What to do, when it is more specific than the fix kind says. */
    how?: string;
};

export const Checks = {
    schema: {
        title: 'Locale shape',
        why: "A locale missing a key doesn't fall back to English, it crashes: the page stays on its loading screen in that language.",
        fix: 'free',
        how: 'Pads missing keys with $?-marked English and removes keys en-US no longer has. If you just added a string, run "npm run l10n -- add-string" instead.',
    },
    'string-arrays': {
        title: 'Lists of strings',
        why: "A positional list must be as long as en-US's, and a markup document can only break paragraphs between its elements.",
        fix: 'free',
    },
    annotations: {
        title: 'Write status markers',
        why: 'A string carries exactly one of $?, $! or $~, or the tools misread whether it needs translating.',
        fix: 'free',
    },
    names: {
        title: 'Names',
        why: 'A name becomes an identifier a creator types, so it must be a single Wordplay name or operator.',
        fix: 'free',
    },
    'degenerate-names': {
        title: 'Garbled names',
        why: 'A name that is a mangled copy of an en-US symbol binds nothing a creator can type.',
        fix: 'free',
    },
    'redundant-names': {
        title: 'Names repeated from en-US',
        why: 'en-US names bind in every locale already, so repeating one adds nothing and reads as translated when it is not.',
        fix: 'free',
    },
    untranslated: {
        title: 'English with no marker',
        why: 'A string identical to en-US with no write status reads as hand-written English, so it is never counted or queued.',
        fix: 'translate',
    },
    'script-leak': {
        title: 'Wrong script',
        why: "A locale written in a non-default script (Roman Urdu) slipped back into the language's usual script.",
        fix: 'translate',
    },
    'collapsed-spaces': {
        title: 'Lost spaces',
        why: 'A translation came back with its spaces stripped, which every other check accepts.',
        fix: 'translate',
    },
    'link-targets': {
        title: 'Broken links',
        why: 'A link whose target was translated or mangled is a 404, or renders as text.',
        fix: 'free',
        how: '"fix" restores what it can from en-US and queues the rest with $! for translation.',
    },
    italics: {
        title: 'Interface names in italics',
        why: 'Italics name a control or input, and a reader looks for it by that name; English left in italics names nothing in their interface.',
        fix: 'free',
        how: '"fix" swaps in this locale\'s word where one is on record; the rest need a person to choose the word.',
    },
    'added-slashes': {
        title: 'Slashes in plain text',
        why: 'Plain text has no italics, so slashes a translation put around a name are shown as written.',
        fix: 'free',
        how: '"fix" takes out slashes the English never had.',
    },
    'reduced-templates': {
        title: 'Strings reduced to their input',
        why: 'A translation that dropped the words around $input says nothing to a screen reader user.',
        fix: 'translate',
    },
    'opposite-strings': {
        title: 'Opposites that say the same thing',
        why: 'When "on" and "off" translate to identical text, the second announcement is silent.',
        fix: 'translate',
    },
    'plural-arms': {
        title: 'Plural forms',
        why: "Each plural arm must say its own number, not another input's.",
        fix: 'translate',
    },
    'example-docs': {
        title: 'Example documentation',
        why: "An example's own docs are localized separately and can fall out of step with its code.",
        fix: 'person',
    },
    'operator-keywords': {
        title: 'Operator keywords',
        why: 'A locale\'s "and", "or", "not" must also name the Boolean functions, or a keyword means nothing as a call.',
        fix: 'free',
    },
    terms: {
        title: 'Term list',
        why: "The locale's word list feeds template inputs, so a malformed or colliding term breaks every string using it.",
        fix: 'person',
    },
    'glossary-words': {
        title: 'Glossary words',
        why: "A glossary word has to be one this locale's text actually uses, or its links teach a word nobody reads.",
        fix: 'person',
        how: '"fix" removes glosses and vowel points; whether the word or the prose is wrong is a person\'s call.',
    },
    'glossary-forms': {
        title: 'Glossary forms',
        why: 'Each inflected form must lead to exactly one term.',
        fix: 'free',
    },
    'pointed-names': {
        title: 'Hebrew vowel points',
        why: 'Nobody types niqqud into code, so a pointed name is one no creator can enter.',
        fix: 'free',
    },
    'sibling-names': {
        title: 'Sibling names',
        why: 'Two members of one definition sharing a name means only one of them can be reached.',
        fix: 'person',
    },
    'typed-input-names': {
        title: 'Type and input names',
        why: 'A type and the input that takes it (Bubble, Phrase.bubble) should be one word, or readers learn two words for one thing.',
        fix: 'person',
    },
    'example-names': {
        title: 'Names inside examples',
        why: 'An example naming a word the locale no longer uses is code that would not run.',
        fix: 'free',
    },
    'basis-names': {
        title: 'Built-in names',
        why: 'Two built-ins sharing a name in one locale make one of them unreachable.',
        fix: 'person',
    },
    unwritten: {
        title: 'Unwritten strings ($?)',
        why: 'An unwritten string falls back to English for every reader of this locale.',
        fix: 'translate',
        how: 'Translate them ("npm run l10n -- translate <locale>"), or write them by hand and remove the $?.',
    },
    'machine-translated': {
        title: 'Machine translated strings ($~)',
        why: "Machine translations are good enough to ship and worth a fluent reader's review; removing the $~ marks one reviewed.",
        fix: 'none',
        how: "Review them in the app's /localize workspace, or leave them.",
    },
    tutorial: {
        title: 'Tutorials',
        why: 'Tutorial lines must keep their structure and delimiters aligned with en-US, or lessons break mid-scene.',
        fix: 'free',
    },
    howto: {
        title: 'How-to guides',
        why: 'A how-to that no longer parses as markup renders truncated, silently.',
        fix: 'free',
    },
    'howto-coverage': {
        title: 'How-to coverage',
        why: 'A how-to missing from a locale, or missing paragraphs its en-US source has, shows readers of that language less than English readers see.',
        fix: 'translate',
        how: 'Translate them ("npm run l10n -- translate <locale> +howto:<id>").',
    },
    example: {
        title: 'Gallery examples',
        why: 'A localized example must stay the same program as its master, or it shows something else.',
        fix: 'free',
    },
    kit: {
        title: 'Kits',
        why: 'Kits are translated in place in a source every locale shares.',
        fix: 'free',
    },
    changelog: {
        title: 'Updates page',
        why: 'A changelog translation that lost its code or links misdescribes the change.',
        fix: 'free',
    },
    datetimes: {
        title: 'Dates and times',
        why: 'Date and time formats come from a pinned CLDR release and must match it.',
        fix: 'free',
    },
    drift: {
        title: 'Translations behind their English',
        why: 'When an en-US string is reworded, its translations still describe the old English, and nothing else notices.',
        fix: 'translate',
        how: '"fix" marks them $!, and a translation run redoes them.',
    },
    artifacts: {
        title: 'Generated files',
        why: 'names.json, the how-to bundles, choose prompts and manifests are built from locale text; a stale one blocks the deploy.',
        fix: 'free',
        how: '"fix" regenerates them; commit the result.',
    },
    translation: {
        title: 'Translator problems',
        why: 'A chunk the model refused, truncated or garbled. The string keeps what it had and is retried on the next run.',
        fix: 'translate',
    },
    other: {
        title: 'Other problems',
        why: 'A report not yet tagged with a check.',
        fix: 'person',
    },
} satisfies Record<string, CheckInfo>;

export type CheckId = keyof typeof Checks;

export function isCheckId(id: string): id is CheckId {
    return Object.hasOwn(Checks, id);
}

/** The id's description, `other` for an unknown one. */
export function getCheck(id: string): CheckInfo {
    return isCheckId(id) ? Checks[id] : Checks.other;
}

/** What to run for a fix kind, if anything. */
export function fixCommand(kind: FixKind): string | undefined {
    switch (kind) {
        case 'free':
            return 'npm run l10n -- fix';
        case 'translate':
            return 'npm run l10n -- fix, then npm run l10n -- translate';
        default:
            return undefined;
    }
}
