/**
 * Cloud Function that turns a contributor's bundle of locale/tutorial edits
 * into a GitHub pull request against `wordplaydev/wordplay`.
 *
 * Inputs
 *  - `locale`: BCP-47 locale code the edits target (e.g. "fr-FR").
 *  - `description`: contributor's free-text rationale for the batch.
 *  - `edits`: map of override-key → revised value. Keys come from the same
 *    `LocalizationDexie` table the client uses, so they cover both regular
 *    locale paths (e.g. `ui.dialog.share.header`) and tutorial paths
 *    (e.g. `tutorial.acts.0.scenes.1.title`). A trailing numeric segment on a
 *    regular locale key indicates a tuple-element edit (e.g. `…labels.0`). A
 *    list value replaces a whole leaf, which only a path a locale writes for
 *    itself may take — see `isListEditPath`.
 *  - `sources`: the text each edit replaced, so an edit to a tutorial, whose
 *    keys are positions, can't land on a line that has since moved.
 *  - `reviews`: map of override-key → machine translated text the contributor
 *    approved as written. Its `$~` mark is removed if it is still that text.
 *
 * Output
 *  - `prUrl`: URL of the resulting GitHub PR on success.
 *  - `skipped`: keys left out because their text has changed. When that is
 *    everything, the call fails with `aborted` instead.
 *
 * The PR body includes the contributor's identity, the rationale, and a
 * per-edit summary table with the original English text, the edited text in
 * the target locale, and a Google-Translate backtranslation of the edited
 * text to English — so a maintainer reviewing the PR can spot deviations
 * without speaking the target language.
 *
 * Requires the `GITHUB_TOKEN` environment variable (already used by the
 * existing contributors PR function).
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { getPullRequestBase, githubHeaders, hasHtmlUrl } from './github.js';
import { isRecord } from './shared/guards.js';
import { noProxy } from './proxyGuard.js';
import { countAgainstDailyLimit } from './dailyLimitError.js';
import type { StringAnalysis } from 'shared-types';
import { analyze } from './analyzeLocalization.js';
import { getFirestore } from 'firebase-admin/firestore';
import {
    decideClaim,
    readClaim,
    SubmissionClaims,
    submissionKey,
} from './submissionClaim.js';
import { applyLocalization, mustTarget } from './applyLocalization.js';
import {
    localeSectionPath,
    mergeSections,
    sectionFileFor,
    sliceForSection,
    type LocaleSection,
} from './localeEditPaths.js';
import { composeBody, composeTitle } from './localizationPullRequest.js';

const REPO_OWNER = 'wordplaydev';
const REPO_NAME = 'wordplay';
const GITHUB_BASE = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;

const cors = {
    cors: [
        '/firebase\.com$/',
        '/127.0.0.1*/',
        'http://localhost:5173',
        'https://test.wordplay.dev',
        'https://wordplay.dev',
    ],
};

export type SubmitLocalizationInputs = {
    locale: string;
    description: string;
    edits: Record<string, string | string[]>;
    /** Absent from a tab opened before approvals existed. */
    sources?: Record<string, string>;
    reviews?: Record<string, string>;
};

export type SubmitLocalizationOutput = {
    prUrl: string;
    skipped: string[];
};

/** Defensive caps so a malformed (or malicious) submission can't run away. */
const LIMITS = {
    maxEdits: 1000,
    /** Higher, since reading costs less than writing and nothing is sent to a
     *  model. Roughly the number of texts in a locale. */
    maxReviews: 5000,
    maxValueLength: 10000,
    maxDescriptionLength: 5000,
};

// ---------------------------------------------------------------------------
// File path resolution
// ---------------------------------------------------------------------------

/**
 * The sections a set of locale edit paths touches, plus `locale.json`.
 *
 * `locale.json` is always included because the quality analysis reads the
 * locale's `glossary` whatever was edited.
 */
function sectionsFor(paths: string[]): LocaleSection[] {
    const sections = new Set<LocaleSection>(['locale.json']);
    for (const path of paths) sections.add(sectionFileFor(path));
    return [...sections];
}

/**
 * Fetch a locale's section files and merge them into one object.
 *
 * Merged, because everything downstream — `setAtPath`, `resolveAtPath`, the
 * glossary analysis, the backtranslation table — was written against a whole
 * locale document and is correct as it stands. Only the reading and writing
 * ends know the text is stored in pieces, which is the same seam the rest of
 * the project draws.
 */
async function fetchLocaleSections(
    token: string,
    locale: string,
    sections: LocaleSection[],
    ref: string,
): Promise<
    | {
          json: Record<string, unknown>;
          files: {
              section: LocaleSection;
              sha: string;
              schema?: string;
              content: string;
          }[];
      }
    | undefined
> {
    const fetched = await Promise.all(
        sections.map(async (section) => {
            const file = await fetchJsonFile(
                token,
                localeSectionPath(locale, section),
                ref,
            );
            return file === undefined ? undefined : ([section, file] as const);
        }),
    );

    const present = fetched.filter((entry) => entry !== undefined);
    if (present.length === 0) return undefined;

    return {
        json: mergeSections(present.map(([, file]) => file)),
        files: present.map(([section, file]) => {
            const schema = file.json['$schema'];
            return {
                section,
                sha: file.sha,
                schema: typeof schema === 'string' ? schema : undefined,
                content: file.content,
            };
        }),
    };
}

/** The tutorials a locale has, each named for its document. */
const Tutorials = ['tutorial', 'tutorial-quick'] as const;

/** Tutorial files all live under static/locales, including en-US. */
function tutorialFilePath(
    locale: string,
    tutorial: (typeof Tutorials)[number],
): string {
    return `static/locales/${locale}/${locale}-${tutorial}.json`;
}

/** A locale's changelog translations, keyed by the entry ids in
 *  `static/updates.json`. There is no en-US counterpart: the English lives in
 *  that structural bundle, which is generated from CHANGELOG.md at build time
 *  and not committed, so an updates row has no "Original English" to quote. */
function updatesFilePath(locale: string): string {
    return `static/locales/${locale}/${locale}-updates.json`;
}

// ---------------------------------------------------------------------------
// GitHub helpers
// ---------------------------------------------------------------------------

async function githubFetch(
    token: string,
    url: string,
    options?: RequestInit,
): Promise<unknown> {
    const response = await fetch(url, {
        ...options,
        headers: githubHeaders(token, options?.headers),
    });
    if (!response.ok) {
        const text = await response.text();
        throw new Error(`GitHub API ${response.status} at ${url}: ${text}`);
    }
    return response.json();
}

/** A JSON file as a branch has it: its text too, to tell whether it changed. */
type JsonFile = { json: Record<string, unknown>; sha: string; content: string };

type GitHubFile = { content: string; sha: string; encoding: string };

/** Whether a contents-API value is one file with content. A directory comes
 *  back as a list, and a file over a megabyte with `content: null`; neither
 *  is a file this callable can read. */
function isGitHubFile(value: unknown): value is GitHubFile {
    return (
        isRecord(value) &&
        typeof value.content === 'string' &&
        typeof value.sha === 'string' &&
        typeof value.encoding === 'string'
    );
}

/** Fetch a file's JSON contents and its blob SHA from a branch: the one the
 *  pull request will be based on, so the SHA is the one its commits replace.
 *  Returns undefined if the file doesn't exist (e.g., no tutorial yet for a new
 *  locale). */
async function fetchJsonFile(
    token: string,
    filePath: string,
    ref: string,
): Promise<JsonFile | undefined> {
    try {
        const file = await githubFetch(
            token,
            `${GITHUB_BASE}/contents/${encodeURIComponent(filePath).replace(
                /%2F/g,
                '/',
            )}?ref=${encodeURIComponent(ref)}`,
        );
        if (!isGitHubFile(file))
            throw new Error(`${filePath} is not a readable file`);
        const decoded = Buffer.from(file.content, 'base64').toString('utf-8');
        return { json: JSON.parse(decoded), sha: file.sha, content: decoded };
    } catch (e) {
        // 404 → file doesn't exist; surface other errors.
        if (e instanceof Error && /404/.test(e.message)) return undefined;
        throw e;
    }
}

/** Create a branch from dev (main where there is none), write a set of files
 *  to it, and open a PR into the same branch.
 *  Each file is committed individually (one commit per file) — small bundles
 *  produce a clean PR; large bundles produce a few extra commits but still
 *  one PR. */
async function createPullRequest(
    token: string,
    base: { branch: string; sha: string },
    branch: string,
    title: string,
    body: string,
    files: { path: string; content: string; existingSha?: string }[],
    commitMessage: string,
): Promise<string> {
    await githubFetch(token, `${GITHUB_BASE}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({
            ref: `refs/heads/${branch}`,
            sha: base.sha,
        }),
    });

    for (const file of files) {
        const encodedPath = file.path
            .split('/')
            .map(encodeURIComponent)
            .join('/');
        const payload: Record<string, unknown> = {
            message: commitMessage,
            content: Buffer.from(file.content, 'utf-8').toString('base64'),
            branch,
        };
        if (file.existingSha !== undefined) payload.sha = file.existingSha;
        await githubFetch(token, `${GITHUB_BASE}/contents/${encodedPath}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
        });
    }

    const pr = await githubFetch(token, `${GITHUB_BASE}/pulls`, {
        method: 'POST',
        body: JSON.stringify({ title, head: branch, base: base.branch, body }),
    });
    if (!hasHtmlUrl(pr)) throw new Error('The pull request has no URL');

    return pr.html_url;
}

// ---------------------------------------------------------------------------
// Backtranslation
// ---------------------------------------------------------------------------

/** Read a locale JSON's glossary words and their other written forms
 *  ({ id: { word, forms?, definition } }) for the literal-term check, tolerating
 *  any shape (returns [] if absent/malformed). */
function extractGlossaryWords(
    json: Record<string, unknown> | undefined,
): { id: string; word: string; forms?: string[] }[] {
    if (json === undefined || !isRecord(json.glossary)) return [];
    const out: { id: string; word: string; forms?: string[] }[] = [];
    for (const id of Object.keys(json.glossary)) {
        const entry = json.glossary[id];
        if (isRecord(entry) && typeof entry.word === 'string') {
            const forms = entry.forms;
            out.push({
                id,
                word: entry.word,
                ...(Array.isArray(forms) &&
                forms.every((form) => typeof form === 'string')
                    ? { forms }
                    : {}),
            });
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export const submitLocalizationBundle = onCall<
    SubmitLocalizationInputs,
    Promise<SubmitLocalizationOutput>
>(
    cors,
    noProxy(async (request) => {
        if (!request.auth)
            throw new HttpsError(
                'unauthenticated',
                'Sign in before submitting localization edits.',
            );

        const {
            locale,
            description,
            edits,
            sources = {},
            reviews = {},
        } = request.data;

        if (
            typeof locale !== 'string' ||
            !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale)
        )
            throw new HttpsError(
                'invalid-argument',
                `Invalid locale: ${locale}`,
            );
        if (typeof description !== 'string')
            throw new HttpsError(
                'invalid-argument',
                'description must be a string.',
            );
        if (description.length > LIMITS.maxDescriptionLength)
            throw new HttpsError(
                'invalid-argument',
                'description is too long.',
            );
        for (const [name, value] of Object.entries({ edits, sources, reviews }))
            if (!isRecord(value))
                throw new HttpsError(
                    'invalid-argument',
                    `${name} must be an object.`,
                );
        for (const [key, value] of [
            ...Object.entries(sources),
            ...Object.entries(reviews),
        ])
            if (
                typeof value !== 'string' ||
                value.length > LIMITS.maxValueLength
            )
                throw new HttpsError(
                    'invalid-argument',
                    `The text given for "${key}" is not a string, or too long.`,
                );
        const entries = Object.entries(edits);
        const reviewKeys = Object.keys(reviews);
        if (entries.length === 0 && reviewKeys.length === 0)
            throw new HttpsError('invalid-argument', 'No edits to submit.');
        if (
            entries.length > LIMITS.maxEdits ||
            reviewKeys.length > LIMITS.maxReviews
        )
            throw new HttpsError(
                'invalid-argument',
                'Too many edits in one bundle.',
            );
        for (const [key, value] of entries) {
            // A list replaces a whole leaf; `setAtPath` decides which paths may
            // take one, and rejects every other.
            const items = Array.isArray(value) ? value : [value];
            if (items.some((item) => typeof item !== 'string'))
                throw new HttpsError(
                    'invalid-argument',
                    `Edit for "${key}" is not a string or a list of strings.`,
                );
            if (items.some((item) => item.length > LIMITS.maxValueLength))
                throw new HttpsError(
                    'invalid-argument',
                    `Edit for "${key}" exceeds maximum length.`,
                );
        }

        const token = process.env.GITHUB_TOKEN;
        if (!token)
            throw new HttpsError(
                'failed-precondition',
                'GITHUB_TOKEN is not configured on the server.',
            );

        // Claim this exact batch before any GitHub or model work, so sending it
        // twice opens one pull request (#1586). A finished claim answers with its
        // pull request; an unfinished one refuses until it finishes or goes stale.
        const auth = request.auth;
        const claim = getFirestore()
            .collection(SubmissionClaims)
            .doc(submissionKey(auth.uid, locale, edits, reviews));
        const decision = await getFirestore().runTransaction(async (t) => {
            const snapshot = await t.get(claim);
            const choice = decideClaim(readClaim(snapshot.data()), Date.now());
            if (choice.kind === 'claim') t.set(claim, { at: Date.now() });
            return choice;
        });
        if (decision.kind === 'done')
            return { prUrl: decision.prUrl, skipped: decision.skipped };
        if (decision.kind === 'pending')
            throw new HttpsError(
                'already-exists',
                'These edits are already being submitted.',
            );

        // A submission is a pull request and a model review, both outside
        // this project, so an account gets a day's worth. Counted once the
        // batch is known to be new: sending one twice opens nothing. A
        // refusal gives the claim back, or tomorrow's try would be told the
        // batch is still being submitted.
        await countAgainstDailyLimit(auth.uid, 'localization').catch(
            async (refused: unknown) => {
                await claim.delete();
                throw refused;
            },
        );

        const openPullRequest = async (): Promise<SubmitLocalizationOutput> => {
            const targets = [...Object.keys(edits), ...reviewKeys].map(
                (key) => {
                    try {
                        return mustTarget(key);
                    } catch (e) {
                        throw new HttpsError(
                            'invalid-argument',
                            e instanceof Error ? e.message : `Bad key ${key}`,
                        );
                    }
                },
            );
            const touches = (document: string) =>
                targets.some((target) => target.document === document);
            const localeSections = sectionsFor(
                targets
                    .filter((target) => target.document === 'locale')
                    .map((target) => target.path),
            );

            // Pull the files this bundle touches, and the en-US text of each
            // for the "Original English" column.
            const base = await getPullRequestBase(
                token,
                GITHUB_BASE,
                githubFetch,
            );
            const fetchTutorials = async (code: string) =>
                (
                    await Promise.all(
                        Tutorials.filter(touches).map(async (tutorial) => {
                            const path = tutorialFilePath(code, tutorial);
                            const file = await fetchJsonFile(
                                token,
                                path,
                                base.branch,
                            );
                            return file && { tutorial, path, ...file };
                        }),
                    )
                ).filter((file) => file !== undefined);
            const [
                targetLocaleFile,
                targetTutorials,
                targetUpdatesFile,
                sourceLocaleFile,
                sourceTutorials,
            ] = await Promise.all([
                touches('locale')
                    ? fetchLocaleSections(
                          token,
                          locale,
                          localeSections,
                          base.branch,
                      )
                    : undefined,
                fetchTutorials(locale),
                touches('updates')
                    ? fetchJsonFile(token, updatesFilePath(locale), base.branch)
                    : undefined,
                fetchLocaleSections(
                    token,
                    'en-US',
                    localeSections,
                    base.branch,
                ),
                fetchTutorials('en-US'),
            ]);

            if (touches('locale') && !targetLocaleFile)
                throw new HttpsError(
                    'not-found',
                    `Locale file not found for ${locale}.`,
                );
            if (targetTutorials.length < Tutorials.filter(touches).length)
                throw new HttpsError(
                    'not-found',
                    `Tutorial file not found for ${locale}.`,
                );
            // A locale with no changelog translations yet has no file to edit, and
            // creating one here would put a single hand-written entry in a bundle the
            // translator otherwise owns.
            if (touches('updates') && !targetUpdatesFile)
                throw new HttpsError(
                    'not-found',
                    `No changelog translations for ${locale} to revise yet.`,
                );
            if (!sourceLocaleFile)
                throw new HttpsError(
                    'internal',
                    'en-US source locale file not found.',
                );

            // Apply the bundle to in-memory copies of the JSON. Throws on invalid paths.
            const documentsFrom = (tutorials: typeof targetTutorials) =>
                Object.fromEntries(
                    tutorials.map(({ tutorial, json }) => [tutorial, json]),
                );
            let applied: ReturnType<typeof applyLocalization>;
            try {
                applied = applyLocalization(
                    {
                        ...documentsFrom(targetTutorials),
                        ...(targetLocaleFile && {
                            locale: targetLocaleFile.json,
                        }),
                        ...(targetUpdatesFile && {
                            updates: targetUpdatesFile.json,
                        }),
                    },
                    {
                        ...documentsFrom(sourceTutorials),
                        locale: sourceLocaleFile.json,
                    },
                    { edits, sources, reviews },
                );
            } catch (e) {
                throw new HttpsError(
                    'failed-precondition',
                    `Could not apply edits: ${
                        e instanceof Error ? e.message : 'unknown error'
                    }`,
                );
            }
            const summaryRows = applied.edits;
            const skipped = applied.skipped.map(({ key }) => key);
            if (summaryRows.length === 0 && applied.reviews.length === 0)
                throw new HttpsError(
                    'aborted',
                    'All of this text has changed since it was edited or approved.',
                );

            // One Claude pass over the edited strings: back-translation (for non-English
            // locales) plus reading-level + glossary-symbolization analysis for review.
            // Null on any failure — the PR still opens, just without these aids.
            const toAnalyze = summaryRows
                .filter((r) => !r.ownList)
                .map((r) => ({ key: r.key, text: r.edited }));
            const analysis =
                toAnalyze.length === 0
                    ? null
                    : await analyze({
                          locale,
                          sourceLocale: 'en-US',
                          strings: toAnalyze,
                          glossary: extractGlossaryWords(
                              targetLocaleFile?.json,
                          ),
                          backTranslate: locale !== 'en-US',
                      });
            const analysisByKey = new Map(
                (analysis ?? []).map((a): [string, StringAnalysis] => [
                    a.key,
                    a,
                ]),
            );

            const rows = summaryRows.map((r) => {
                const a = analysisByKey.get(r.key);
                return {
                    ...r,
                    // A row left out of the analysis has no back-translation, which is
                    // the honest thing to show for a word list nobody translated.
                    backtranslation:
                        locale === 'en-US'
                            ? r.edited
                            : (a?.backTranslation ?? ''),
                    analysis: a,
                };
            });

            // Compose PR body using the contributor's auth context.
            const userRecord = await (
                await import('firebase-admin/auth')
            )
                .getAuth()
                .getUser(auth.uid)
                .catch(() => undefined);
            const contributor = {
                uid: auth.uid,
                name: userRecord?.displayName ?? auth.token.name ?? null,
                email: userRecord?.email ?? auth.token.email ?? null,
            };

            const branch = `localize/${locale}-${Date.now()}`;
            const title = composeTitle(
                locale,
                rows.length,
                applied.reviews.length,
            );
            const body = composeBody({
                contributor,
                locale,
                description,
                edits: rows,
                reviews: applied.reviews,
                skipped: applied.skipped,
            });

            // Format JSON with Prettier so the PR diff only shows the contributor's
            // text changes, not whitespace churn from re-serializing the file.
            //
            // Subtle: prettier's JSON formatter inspects the input layout to decide
            // whether short objects/arrays stay on one line. Feeding it a minified
            // `JSON.stringify(json)` makes it collapse everything that fits in 80
            // columns, producing a layout that differs from `npx prettier --write`
            // on the repo file (which sees the existing expanded layout and
            // preserves it). That diff manifests as massive line-break churn in
            // every PR. Pre-indenting the input with `JSON.stringify(json, null, 4)`
            // matches the reference layout — verified to round-trip the on-disk
            // files byte-for-byte.
            // Loaded on use: every function's cold start runs index.ts, and
            // only this handler formats.
            const { default: prettier } = await import('prettier');
            const formatJson = (json: Record<string, unknown>) =>
                prettier.format(JSON.stringify(json, null, 4), {
                    parser: 'json',
                    tabWidth: 4,
                });

            const files: {
                path: string;
                content: string;
                existingSha: string;
            }[] = [];
            /** Add a file to the pull request, if the bundle changed it. */
            const addFile = async (
                path: string,
                json: Record<string, unknown>,
                before: { sha: string; content: string },
            ) => {
                const content = await formatJson(json);
                if (content !== before.content)
                    files.push({ path, content, existingSha: before.sha });
            };
            if (targetLocaleFile)
                for (const file of targetLocaleFile.files)
                    await addFile(
                        localeSectionPath(locale, file.section),
                        sliceForSection(
                            targetLocaleFile.json,
                            file.section,
                            file.schema,
                        ),
                        file,
                    );
            for (const file of targetTutorials)
                await addFile(file.path, file.json, file);
            if (targetUpdatesFile)
                await addFile(
                    updatesFilePath(locale),
                    targetUpdatesFile.json,
                    targetUpdatesFile,
                );

            // When running in the Functions emulator, do everything up to (but not
            // including) the PR creation: validate, fetch source files, apply edits,
            // backtranslate, compose the body. Then log the would-be PR summary and
            // return a fake URL so the client still sees a "success" round-trip. This
            // lets local development exercise the full pipeline without producing real
            // GitHub branches and PRs.
            if (process.env.FUNCTIONS_EMULATOR === 'true') {
                const summary = [
                    '',
                    '═══════════════════════════════════════════════════════════',
                    ' Localization submission — emulator dry run (no PR created)',
                    '═══════════════════════════════════════════════════════════',
                    `Branch:  ${branch}`,
                    `Title:   ${title}`,
                    `Files:   ${files.length}`,
                    ...files.map(
                        (f) => `  • ${f.path} (${f.content.length} bytes)`,
                    ),
                    '',
                    '--- PR body ---',
                    body,
                    '--- end PR body ---',
                    '═══════════════════════════════════════════════════════════',
                    '',
                ].join('\n');
                console.log(summary);
                return { prUrl: `emulator://dry-run/${branch}`, skipped };
            }

            const prUrl = await createPullRequest(
                token,
                base,
                branch,
                title,
                body,
                files,
                `Localization edits for ${locale}`,
            );

            return { prUrl, skipped };
        };

        try {
            const result = await openPullRequest();
            await claim.set({ at: Date.now(), ...result });
            return result;
        } catch (error) {
            // Release the claim so the contributor can try again.
            await claim.delete().catch(() => undefined);
            throw error;
        }
    }),
);
