// A how to is an explanation for how to combine two or more concepts to achieve a particular behavior in a project
// (e.g., making a phrase spin, moving a phrase with a pointer or keyboard, creating an animated multi-step scene).
// This is the data structure that defines a how to's content and metadata.
import { parseLocaleDoc } from '#locale/LocaleText.ts';
import { isRecord, isStringArray } from '#util/guards.ts';
import { includesString, keysOf } from '#util/nullable.ts';
import type Markup from '#nodes/Markup.ts';
import getPreferredSpaces from '#parser/getPreferredSpaces.ts';
import type Spaces from '#parser/Spaces.ts';
import { toMarkup } from '#parser/toMarkup.ts';

// How to category IDs. (The text to describe them live in locale definitions.
// The order of these categories is the order they appear in the interface.
export const HowToCategories = {
    characters: 0,
    styling: 1,
    layout: 2,
    music: 3,
    randomization: 4,
    remembering: 5,
    animation: 6,
    stories: 7,
    motion: 8,
    video: 9,
    organizing: 10,
    gallery: 11, // created by users and stored in the project's gallery
} as const;

export type HowToCategory = keyof typeof HowToCategories;

// A mapping of how to IDs to categories. Must be declared here to add to the project.
// If they're not added, they won't appear in the interface. We make them explicit here
// to allow drafts in the repository that aren't yet ready to be shown. We just
// have to remember to add them when they're ready!
export const HowToMetadata = {
    'animate-phrase': { category: 'characters' },
    'move-phrase': { category: 'characters' },
    'custom-characters': { category: 'characters' },
    'styling-text': { category: 'characters' },
    'animated-scene': { category: 'stories' },
    'interactive-scene': { category: 'stories' },
    'move-between-content': { category: 'stories' },
    'repeat-a-round': { category: 'stories' },
    'layering-images': { category: 'stories' },
    'stage-effects': { category: 'stories' },
    'shake-phrase': { category: 'randomization' },
    'video-grid': { category: 'video' },
    'track-points': { category: 'remembering' },
    'track-game-state': { category: 'remembering' },
    'offer-choices': { category: 'remembering' },
    'choose-adventure': { category: 'remembering' },
    'repeating-a-movement': { category: 'characters' },
    'arrange-in-a-row': { category: 'layout' },
    'stack-up-and-down': { category: 'layout' },
    'make-a-grid': { category: 'layout' },
    'make-many-copies': { category: 'layout' },
    'arrange-in-any-shape': { category: 'layout' },
    'follow-the-pointer': { category: 'characters' },
    'your-own-template': { category: 'characters' },
    'count-with-time': { category: 'animation' },
    'show-time-in-another-city': { category: 'animation' },
    'react-to-sound': { category: 'animation' },
    'pick-from-a-list': { category: 'randomization' },
    'show-when': { category: 'remembering' },
    'gravity-and-bouncing': { category: 'motion' },
    'gallery-how-to': { category: 'gallery' },
    'mix-languages-in-text': { category: 'styling' },
    'party-text': { category: 'styling' },
    'find-text-with-patterns': { category: 'styling' },
    'draw-the-music': { category: 'music' },
    'play-a-sound-effect': { category: 'music' },
    'music-follows-the-action': { category: 'music' },
    'choose-an-instrument': { category: 'music' },
    'write-rhythm': { category: 'music' },
    'layer-an-arrangement': { category: 'music' },
    'sing-words': { category: 'music' },
    'split-into-sources': { category: 'organizing' },
} satisfies Record<string, { category: HowToCategory }>;

export const HowToIDs = keysOf(HowToMetadata);

export type HowToID = keyof typeof HowToMetadata;

/**
 * The schema for a how to. This is parsed and generated based on the serialized format of a how to document.
 */
type HowTo = {
    /**
     * A unique identifier that determines 1) the folder in /static/ in which it's stored, 2) the id in the URL in the guide.
     * It must be valid URL characters in a URL path name [a-zA-Z0-9_-].
     * */
    id: HowToID;
    /** A title that finishes the sentence "how to..." */
    title: string;
    /** The category the example belongs in */
    category: HowToCategory;
    /** The markup and example code that explains how to. Arbitrary  */
    content: Markup;
    /** A hand curated list of related how to IDs  */
    related: HowToID[];
};

/**
 * A serializable how-to, as stored in a per-locale `{locale}-how.json` bundle.
 * The bundle is generated at build time from the authoring `.txt` files (see
 * src/util/verify-locales/buildHowTos.ts) so the guide can load all how-tos in a
 * single request. The `body` is the raw markup (re-parsed at load) to keep the
 * artifact human-diffable; concept references are derived at runtime from the parsed
 * content (see ConceptIndex.getHowTosForConcept).
 */
export type HowToBundleEntry = {
    id: HowToID;
    title: string;
    category: HowToCategory;
    body: string;
    related: HowToID[];
};

export type HowToBundle = HowToBundleEntry[];

const HowToCategoryNames = keysOf(HowToCategories);

/** Whether a string names a how-to category. */
export function isHowToCategory(text: string): text is HowToCategory {
    return includesString(HowToCategoryNames, text);
}

/** Whether a string names a how-to. */
export function isHowToID(text: string): text is HowToID {
    return includesString(HowToIDs, text);
}

/** Whether fetched JSON is a how-to bundle: a list of entries with the
 *  fields the bundle writer emits. */
export function isHowToBundle(data: unknown): data is HowToBundle {
    return (
        Array.isArray(data) &&
        data.every(
            (entry) =>
                isRecord(entry) &&
                typeof entry.id === 'string' &&
                isHowToID(entry.id) &&
                typeof entry.title === 'string' &&
                typeof entry.category === 'string' &&
                isHowToCategory(entry.category) &&
                typeof entry.body === 'string' &&
                isStringArray(entry.related) &&
                entry.related.every(isHowToID),
        )
    );
}

/** Reconstruct a runtime HowTo from a bundle entry, re-parsing the raw body. */
export function bundleEntryToHowTo(entry: HowToBundleEntry): HowTo {
    return {
        id: entry.id,
        title: entry.title,
        category: entry.category,
        content: parseLocaleDoc(entry.body).markup,
        related: entry.related,
    };
}

/**
 * Parses a text file into a how to data structure, or null if it's not valid.
 * The format of a how to is just:
 * [title]
 * [content, can be multiple lines]
 * [comma separated list of related how to IDs]
 */
export function parseHowTo(
    id: string,
    text: string,
): {
    how: HowTo | null;
    body: string | null;
    error: string | null;
    /**
     * The body's own spacing, for a caller that rewrites the file. A markup `Words`
     * token stops at every newline, so a paragraph's soft line breaks live here
     * rather than in any token's text — pass this to `howToToString` or they are
     * gone, and the file's sentences run together (#1364).
     */
    spaces: Spaces | null;
} {
    if (!isHowToID(id)) {
        return {
            how: null,
            body: null,
            spaces: null,
            error: `how to '${id}' is not a valid how to ID. Make sure it's defined in HowTo.ts`,
        };
    }

    const howToID = id;

    const lines = text.trim().split('\n');
    if (lines.length < 3)
        return {
            how: null,
            body: null,
            spaces: null,
            error:
                'Only found ' +
                lines.length +
                ' lines in the how to file, but expected 3',
        };

    // First line is the title.
    const title = lines.shift();
    if (title === undefined)
        return {
            how: null,
            body: null,
            spaces: null,
            error: "Couldn't find a title.",
        };

    // Last line are the related how to IDs.
    const related =
        lines
            .pop()
            ?.split(',')
            .map((id) => id.trim()) ?? [];

    for (const rel of related) {
        if (!isHowToID(rel)) {
            return {
                how: null,
                body: null,
                spaces: null,
                error: `Related how to '${rel}' is not in the list of how to IDs. Make sure it's defined in HowTo.ts.`,
            };
        }
    }

    // The raw markup between the title and related lines. Returned so callers (e.g. the
    // bundle generator) can persist the body without re-implementing this split.
    const body = lines.join('\n').trim();
    // `toMarkup` rather than `parseLocaleDoc`, which discards the spacing: it returns the
    // tokenizer's own `Spaces`, which is the only record of where this body's lines break.
    // It is already the pair `checkHowToBody` uses for its coverage assertion.
    const [content, spaces] = toMarkup(body);

    // Parse the text into the how to data structure
    return {
        body,
        spaces,
        how: {
            id: howToID,
            title,
            category: HowToMetadata[howToID].category,
            content: content,
            related: related.filter(isHowToID),
        },
        error: null,
    };
}

/**
 * Serialize a how-to back to its file form.
 *
 * Pass the `spaces` `parseHowTo` returned whenever the file is being rewritten.
 * Without them `getPreferredSpaces` starts from an empty map, and since
 * `Paragraph.segments` declares no spacing, every segment in a paragraph is joined
 * with nothing — which is what ran translated sentences together and flattened every
 * block example onto one line (#1364).
 */
export function howToToString(howTo: HowTo, spaces?: Spaces): string {
    return (
        howTo.title +
        '\n\n' +
        howTo.content.toWordplay(spaces ?? getPreferredSpaces(howTo.content)) +
        '\n\n' +
        howTo.related.join(', ')
    );
}

export type { HowTo as default };
