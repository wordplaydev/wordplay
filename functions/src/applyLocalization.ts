import {
    englishDisplay,
    isListEditPath,
    listDisplay,
    resolveAtPath,
} from './localeEditPaths.js';
import {
    approveText,
    isStillText,
    targetOf,
    textAt,
    writeText,
    type LocaleDocument,
    type TextTarget,
} from './localeText.js';
import type { ReviewRow, SkippedRow } from './localizationPullRequest.js';

export type LocalizationBundle = {
    edits: Record<string, string | string[]>;
    /** The text each edit replaced, when the client knows it. */
    sources: Record<string, string>;
    /** Machine translations approved as they were: key → the text approved. */
    reviews: Record<string, string>;
};

/** Parsed files, by which document each is. A missing one isn't in the locale. */
export type LocaleDocuments = Partial<
    Record<LocaleDocument, Record<string, unknown>>
>;

export type AppliedEdit = {
    key: string;
    sourceEnglish: string;
    edited: string;
    /** True for a list a locale writes for itself. Such a row is left out of
     *  the analysis pass: back-translating a word list says nothing, and
     *  en-US's list isn't its source. */
    ownList: boolean;
};

/** Resolve a key, throwing for one that names no text: the client sent
 *  something it never should, and dropping it quietly would lose work. */
export function mustTarget(key: string): TextTarget {
    const target = targetOf(key);
    if (target === undefined) throw new Error(`${key} isn't a place with text`);
    return target;
}

/** The English a row is read against; empty where none is kept. */
function englishAt(english: LocaleDocuments, target: TextTarget): string {
    const root = english[target.document];
    if (root === undefined) return '';
    return target.tutorial !== undefined
        ? (textAt(root, target) ?? '')
        : englishDisplay(resolveAtPath(root, target.path), target.index);
}

/**
 * Apply a bundle to a locale's files, in place.
 *
 * Approvals go first, so that approving a document and editing one paragraph
 * of it both count. A tutorial's text is found by its position, which moves
 * whenever a line is added, so an edit there is applied only where the text it
 * replaced still is.
 */
export function applyLocalization(
    documents: LocaleDocuments,
    english: LocaleDocuments,
    { edits, sources, reviews }: LocalizationBundle,
): { edits: AppliedEdit[]; reviews: ReviewRow[]; skipped: SkippedRow[] } {
    const applied: AppliedEdit[] = [];
    const approved: ReviewRow[] = [];
    const skipped: SkippedRow[] = [];

    const rootOf = (key: string, target: TextTarget) => {
        const root = documents[target.document];
        if (root === undefined)
            throw new Error(`There is no file to change for ${key}`);
        return root;
    };

    for (const [key, text] of Object.entries(reviews)) {
        const target = mustTarget(key);
        const outcome = approveText(rootOf(key, target), target, text);
        if (outcome === 'approved')
            approved.push({
                key,
                sourceEnglish: englishAt(english, target),
                text,
            });
        // Already unmarked, by someone else or by approving the whole list this
        // is part of: there is nothing left to do or to report.
        else if (outcome === 'changed')
            skipped.push({ key, kind: 'review', text });
    }

    for (const [key, value] of Object.entries(edits)) {
        const target = mustTarget(key);
        const root = rootOf(key, target);
        const display = Array.isArray(value) ? listDisplay(value) : value;
        const source = sources[key];
        if (
            target.tutorial !== undefined &&
            (textAt(root, target) === undefined ||
                (source !== undefined && !isStillText(root, target, source)))
        ) {
            skipped.push({ key, kind: 'edit', text: display });
            continue;
        }
        const ownList = Array.isArray(value) && isListEditPath(target.path);
        // Read what the locale had before the write, since a list's "before"
        // is its own previous list rather than anything in en-US.
        const before = ownList
            ? listDisplay(resolveAtPath(root, target.path))
            : englishAt(english, target);
        writeText(root, target, value);
        applied.push({ key, sourceEnglish: before, edited: display, ownList });
    }

    return { edits: applied, reviews: approved, skipped };
}
