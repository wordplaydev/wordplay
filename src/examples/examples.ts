import Gallery, { GallerySchemaLatestVersion } from '#db/galleries/Gallery.ts';
import versioned from '#db/locales/versioned.ts';
import type { ExampleGalleryID } from './exampleGalleryIDs';
import { moderatedFlags } from '#db/projects/Moderation.ts';
import {
    ProjectSchemaLatestVersion,
    type SerializedPreview,
    type SerializedProject,
} from '#db/projects/ProjectSchemas.ts';
import type { GalleryText } from '#locale/GalleryTexts.ts';
import { localeToString } from '#locale/Locale.ts';
import type Locales from '#locale/Locales.ts';
import { parseNames } from '#parser/parseBind.ts';
import { toTokens } from '#parser/toTokens.ts';
import UnicodeString from '#unicode/UnicodeString.ts';
import { must } from '#util/nullable.ts';
import { parsePreamble, type Preamble } from './preamble';

/** This mirrors the static path to examples, but also helps distinguish project IDs from example project names. */
export const ExamplePrefix = 'example-';

/**
 * `.wp` example files may optionally begin with a single-grapheme preview
 * glyph on its own line, before the project title. If present, it ships as
 * the project's persisted preview (mode: 'auto', value precomputed at build
 * time by scripts/precompute-previews.ts). Legacy files without a preview
 * line fall through to the on-demand preview queue.
 */
function parsePreviewLine(line: string): string | undefined {
    const trimmed = line.trim();
    if (trimmed.length === 0) return undefined;
    const us = new UnicodeString(trimmed);
    return us.getLength() === 1 ? trimmed : undefined;
}

/**
 * Everything a `.wp` file says before its first source, and the text that
 * follows.
 *
 * One function so the corpus guard and the parser cannot disagree about where
 * a preamble lives — which matters more than it looks, because a preamble read
 * one line too late becomes a phantom source at index 0, and index 0 is the
 * project's main source.
 */
export function peelHeader(project: string): {
    previewGlyph: string | undefined;
    name: string;
    preamble: Preamble;
    rest: string;
} {
    let lines = project.split('\n');

    // Optional preview-glyph first line. If present, peel it off so the
    // second line is the project name as in the legacy format.
    const previewGlyph = parsePreviewLine(lines[0] ?? '');
    if (previewGlyph !== undefined) lines = lines.slice(1);

    // The first line of the (possibly peeled) body is the project name.
    const name = must(lines[0], 'a project name line').trim();

    // Then the optional metadata block (#152), which an exported project file
    // carries and nothing in the examples corpus ever may. See preamble.ts.
    const { preamble, end } = parsePreamble(lines.slice(1));

    return {
        previewGlyph,
        name,
        preamble,
        rest: lines.slice(1 + end).join('\n'),
    };
}

export function parseSerializedProject(
    project: string,
    id: string,
    /**
     * When given, the project's declared locales, overriding the tags derived
     * from source-header names. A per-locale translation of an example can't
     * always self-declare through its headers: a master like AnimatedName tags
     * its source names pedagogically, so header tags describe content, not the
     * file's language.
     */
    locales?: string[],
): SerializedProject {
    const { previewGlyph, name, preamble, rest } = peelHeader(project);

    // Split the file by "===" lines
    const files = rest.split(/(?==== .*\n)/g);

    // Split the files by header and code
    const languages: Set<string> = new Set();

    const sources = files.map((file) => {
        const EOL = file.indexOf('\n') + 1;
        const header = file.substring(0, EOL);
        const names = header.replace('===', '').trim();
        const code = file.substring(EOL);
        for (const name of parseNames(toTokens(names)).names) {
            const locale = name.language?.getLocaleID();
            if (locale) languages.add(localeToString(locale));
        }
        return { names, code, caret: 0 };
    });

    const preview: SerializedPreview | undefined =
        previewGlyph !== undefined
            ? {
                  mode: preamble.preview ?? 'auto',
                  text: previewGlyph,
                  foreground: null,
                  background: null,
                  face: null,
                  characterName: null,
              }
            : undefined;

    // Return stuff for display
    return {
        v: ProjectSchemaLatestVersion,
        name,
        id,
        sources: sources,
        locales:
            locales !== undefined && locales.length > 0
                ? locales
                : // A file that declares its locales is more reliable than the
                  // tags on its source names: a project may declare one whose
                  // text failed to load, which derivation would lose.
                  (preamble.locales ??
                  (languages.size === 0 ? ['en-US'] : Array.from(languages))),
        owner: null,
        collaborators: [],
        public: true,
        listed: true,
        archived: false,
        persisted: false,
        timestamp: Date.now(),
        gallery: null,
        flags: moderatedFlags(),
        nonPII: [],
        chat: null,
        history: [],
        restrictedGallery: false,
        viewers: [],
        commenters: [],
        // Omit the key when there's no preview glyph; `preview` is exactly
        // optional, and Firestore rejects an undefined field value.
        ...(preview !== undefined && { preview }),
        stamps: { lamport: 0, fields: {} },
        crdt: null,
        remixOf: null,
        // An example is a file, not a cloud document; it borrows no kits.
        dependencies: [],
        // An example is nobody's project to organize or consent for; it is
        // read-only and never persisted (see ProjectsDatabase.get).
        folder: null,
        researchConsent: false,
        // Nor is it anyone's to publish as a kit.
        kit: null,
        kitSource: 0,
    };
}

/** Fetch one `.wp` file, or undefined if it doesn't exist or isn't one. */
async function fetchExampleFile(url: string): Promise<string | undefined> {
    const response = await fetch(versioned(url));
    if (!response.ok) return undefined;
    const text = await response.text();
    // A hosting SPA fallback can serve HTML with a 200; never parse markup as a project.
    if (text.trimStart().startsWith('<')) return undefined;
    return text;
}

/**
 * Asynchronously fetch the example, in the viewer's chosen locales when
 * translations exist (#1310). Each locale's translation is a complete
 * rewrite-mode file at `/examples/<locale>/<Name>.wp`; one chosen locale is
 * served directly, several are composited into one multilingual project, and
 * a locale without a file falls back to the en-US master. This shapes only
 * read-only example loading — a persisted project's locales are never derived
 * from the viewer's (#1246).
 */
export async function getExample(
    id: string,
    /** The viewer's chosen locale codes, in preference order. Empty = the
     *  en-US master, as before per-locale translations existed. */
    locales: string[] = [],
): Promise<SerializedProject | undefined> {
    const name = id.split('-')[1];
    try {
        const chosen = locales.filter(
            (locale, index) => locales.indexOf(locale) === index,
        );
        const translated = chosen.filter((locale) => locale !== 'en-US');
        const [master, ...translations] = await Promise.all([
            fetchExampleFile(`/examples/${name}.wp`),
            ...translated.map((locale) =>
                fetchExampleFile(`/examples/${locale}/${name}.wp`),
            ),
        ]);
        if (master === undefined) return undefined;

        // The available representation of each chosen locale, in preference
        // order: its translation, or the master for en-US itself.
        const inputs = chosen.flatMap((locale) => {
            if (locale === 'en-US') return [{ locale, text: master }];
            const text = translations[translated.indexOf(locale)];
            return text === undefined ? [] : [{ locale, text }];
        });

        // Nothing translated (or no locales given): the master, as always.
        if (inputs.length === 0) return parseSerializedProject(master, id);

        // A viewer whose primary locale has no translation reads the en-US
        // fallback, so the master becomes the base with the rest appended.
        const primaryInput = inputs[0];
        if (
            primaryInput !== undefined &&
            primaryInput.locale !== chosen[0] &&
            !inputs.some((input) => input.locale === 'en-US')
        )
            inputs.unshift({ locale: 'en-US', text: master });

        // One available locale: serve its file directly, declaring the locale
        // it was fetched for (its headers can't always self-declare).
        const [onlyInput, ...moreInputs] = inputs;
        if (onlyInput !== undefined && moreInputs.length === 0)
            return parseSerializedProject(
                onlyInput.text,
                id,
                onlyInput.locale === 'en-US' ? undefined : [onlyInput.locale],
            );

        // Several: composite them. Dynamically imported because compositing
        // parses sources, and examples.ts is statically reachable from every
        // page through the database — the import budget
        // (importGraph.test.ts) is why.
        const { compositeExample } = await import('./compositeExample');
        const [base, ...secondaries] = inputs.map((input) => ({
            locale: input.locale,
            project: parseSerializedProject(
                input.text,
                id,
                input.locale === 'en-US' ? undefined : [input.locale],
            ),
        }));
        if (base === undefined) return undefined;
        return compositeExample(id, base, secondaries);
    } catch (error) {
        console.error(error);
        return undefined;
    }
}

function createGallery(
    id: ExampleGalleryID,
    text: Record<string, GalleryText>,
    projects: string[],
    locales: Locales,
) {
    return new Gallery({
        v: GallerySchemaLatestVersion,
        id,
        // No vanity path, though these ids are the human-readable names a
        // vanity path exists to provide. A second address for the same page is
        // a canonical-URL problem in the sitemap for no gain — so the ids are
        // reserved in galleryPath.ts instead, and nobody else can claim them.
        path: null,
        pathAliases: [],
        name: Object.fromEntries(
            Object.entries(text).map(([locale, t]) => [locale, t.name]),
        ),
        description: Object.fromEntries(
            Object.entries(text).map(([locale, t]) => [locale, t.description]),
        ),
        words: [],
        projects: projects.map((name) => ExamplePrefix + name),
        characters: [],
        curators: [],
        creators: [],
        public: true,
        // The developers' own galleries, so already curated. `words` stays
        // empty on purpose: their projects are searched in full rather than
        // through the prefilter it exists for.
        moderation: 'approved',
        moderatedAt: null,
        flags: moderatedFlags(),
        howTos: [],
        howToExpandedVisibility: false,
        howToExpandedGalleries: [],
        howToViewers: {},
        howToViewersFlat: [],
        howToGuidingQuestions: locales.getUnannotatedTexts(
            (l) => l.ui.howto.configuration.guidingQuestions.default,
        ),
        howToReactions: locales.getTextStructure(
            (l) => l.ui.howto.configuration.reactions.default,
        ),
    });
}

export function getExampleGalleries(locales: Locales): Gallery[] {
    const locale = locales.getLocales();
    return [
        createGallery(
            'Games',
            Object.fromEntries(
                locale.map((l) => [localeToString(l), l.gallery.games]),
            ),
            [
                'HeartAttack',
                'ShowAndTell',
                'BuildingBlocks',
                'Adventure',
                'BasketballStar',
                'HummingBird',
                'Maze',
                'WhatWord',
                'Catch',
                'Madlib',
                'WheresWaldough',
                'KatakanaGuess',
                'FrenchNumbers',
            ],
            locales,
        ),
        createGallery(
            'Visualizations',
            Object.fromEntries(
                locale.map((l) => [
                    localeToString(l),
                    l.gallery.visualizations,
                ]),
            ),
            [
                'Amplitude',
                'PointerTrail',
                'CodeGap',
                'Garden',
                'Letters',
                'Poem',
                'Questions',
                'RainingKitties',
                'RotatingBinary',
                'FontMachine',
                'Pumpkin',
                'Size',
                'FloatingFoods',
                'AnimatedName',
                'WordplayTrace',
                'ContourWave',
                'Colors',
            ],
            locales,
        ),
        createGallery(
            'Motion',
            Object.fromEntries(
                locale.map((l) => [localeToString(l), l.gallery.motion]),
            ),
            [
                'Hira',
                'Layers',
                'Chamber',
                'GlyphPile',
                'Orbits',
                'Pounce',
                'FootBall',
                'Christmas',
                'Easing',
                'Echo',
                'Laughing',
                'Layouts',
                'Mumble',
                'WildTransforms',
                'Effects',
            ],
            locales,
        ),
        createGallery(
            'Music',
            Object.fromEntries(
                locale.map((l) => [localeToString(l), l.gallery.music]),
            ),
            [
                'Instruments',
                'Birthday',
                'Conductor',
                'RowYourBoat',
                'CatScat',
                'Chimes',
                'Fireworks',
                'Lyrics',
                'VirtualPiano',
                'Band',
            ],
            locales,
        ),
        createGallery(
            'AV',
            Object.fromEntries(
                locale.map((l) => [localeToString(l), l.gallery.av]),
            ),
            [
                'Listen',
                'Talk',
                'SpokenWords',
                'MagicWords',
                'RainingLetters',
                'Video',
                'PitchNotes',
                'Hand',
                'Face',
                'FaceTalk',
            ],
            locales,
        ),
        createGallery(
            'MicroBit',
            Object.fromEntries(
                locale.map((l) => [localeToString(l), l.gallery.microbit]),
            ),
            [
                'HungryLadybug',
                'ShakeDice',
                'RockPaperScissors',
                'Clicker',
                'SpiritLevel',
                'PixelPet',
                'QuickDraw',
                'SteadyHand',
                'TiltTones',
                'LightPainter',
            ],
            locales,
        ),
        createGallery(
            'Stories',
            Object.fromEntries(
                locale.map((l) => [localeToString(l), l.gallery.stories]),
            ),
            [
                'Pears',
                'CatWalk',
                'Dialog',
                'JapaneseClass',
                'PersonalMap',
                'SlideShow',
                'AdoboRecipe',
            ],
            locales,
        ),
        createGallery(
            'Tools',
            Object.fromEntries(
                locale.map((l) => [localeToString(l), l.gallery.tools]),
            ),
            [
                'Calculator',
                'Clock',
                'Literacy',
                'Timer',
                'Headlines',
                'SentenceLength',
                'StudyModeMeter',
                'Patterns',
                'Chatterbox',
            ],
            locales,
        ),
    ];
}
