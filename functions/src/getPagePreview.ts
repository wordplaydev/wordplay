import { foldGalleryPath } from './galleryPath.js';
import { arrayContains, equals, runQuery } from './preview/firestoreRest.js';
import type express from 'express';
import { isRecord } from './shared/guards.js';
import type { Request } from 'firebase-functions/v2/https';
import {
    ExampleGalleries,
    ExamplePrefix,
    getStringField,
    getStringMapField,
    injectPreviewHead,
    parsePreviewPath,
    parseWpProjectName,
    pickLocalizedText,
    resolveMultilingualName,
    withoutAnnotations,
    type FirestoreRestDocument,
    type PreviewMeta,
    type PreviewTarget,
    isFirestoreRestDocument,
} from './preview/shared.js';
import { canonicalOrigin } from './origin.js';

/**
 * Serves project and gallery URLs (via Firebase Hosting rewrites) as the SPA
 * shell with server-injected <title>/og:* metadata, so shared links unfurl
 * and crawlers see real titles (#1133). Public docs are read through the
 * Firestore REST API with no credentials, so security rules — not this code —
 * decide what is visible; private or missing docs get the shell untouched,
 * which is exactly what static hosting served before this function existed.
 */

const FETCH_TIMEOUT_MS = 5000;
const SHELL_TTL_MS = 60_000;
const LOCALE_TTL_MS = 60 * 60_000;
/** As long as the CDN keeps an answer, so the two never disagree for longer. */
const META_TTL_MS = 5 * 60_000;
const META_CACHE_SIZE = 500;

async function fetchText(url: string): Promise<string | undefined> {
    try {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            // `/locales/**` is served `immutable` with a year's max-age
            // (firebase.json), which is safe only for a URL carrying a content
            // hash — and this one cannot, because `versioned()`'s table lives in
            // the app bundle, which `functions/` cannot import. Freshness here
            // is `localeCache`'s TTL instead, so nothing in between may hold a
            // copy on our behalf.
            headers: { 'Cache-Control': 'no-cache' },
        });
        if (!response.ok) return undefined;
        return await response.text();
    } catch (error) {
        console.error(`GET ${url} failed`, error);
        return undefined;
    }
}

/** In-memory caches; per-instance, refreshed on TTL and kept stale on error. */
let shellCache: { html: string; fetched: number } | undefined;
const localeCache = new Map<string, { json: unknown; fetched: number }>();

async function getShell(origin: string): Promise<string | undefined> {
    if (shellCache && Date.now() - shellCache.fetched < SHELL_TTL_MS)
        return shellCache.html;
    const html = await fetchText(`${origin}/200.html`);
    // Guard against a proxy error page or truncated read; stale is better.
    if (html !== undefined && html.includes('</head>'))
        shellCache = { html, fetched: Date.now() };
    return shellCache?.html;
}

/** The `gallery` block of a locale's JSON, fetched from hosting's static assets. */
async function getLocaleGalleryText(
    origin: string,
    locale: string,
): Promise<
    Record<string, { name?: string; description?: string }> | undefined
> {
    // The locale segment was decoded from a URL; only fetch plausible locale codes.
    if (!/^[A-Za-z0-9-]{2,20}$/.test(locale)) return undefined;
    const cached = localeCache.get(locale);
    if (cached && Date.now() - cached.fetched < LOCALE_TTL_MS)
        return asGalleryText(cached.json);
    const text = await fetchText(`${origin}/locales/${locale}/${locale}.json`);
    if (text === undefined) return asGalleryText(cached?.json);
    try {
        const json: unknown = JSON.parse(text);
        localeCache.set(locale, { json, fetched: Date.now() });
        return asGalleryText(json);
    } catch {
        return asGalleryText(cached?.json);
    }
}

function asGalleryText(
    json: unknown,
): Record<string, { name?: string; description?: string }> | undefined {
    if (!isRecord(json) || !isRecord(json.gallery)) return undefined;
    // Each entry is kept only for the text fields it actually carries.
    return Object.fromEntries(
        Object.entries(json.gallery)
            .filter((entry): entry is [string, Record<string, unknown>] =>
                isRecord(entry[1]),
            )
            .map(([id, text]) => [
                id,
                {
                    ...(typeof text.name === 'string'
                        ? { name: text.name }
                        : {}),
                    ...(typeof text.description === 'string'
                        ? { description: text.description }
                        : {}),
                },
            ]),
    );
}

async function fetchFirestoreDoc(
    collection: 'projects' | 'galleries',
    id: string,
): Promise<FirestoreRestDocument | undefined> {
    const project = process.env.GCLOUD_PROJECT ?? 'demo-wordplay';
    const emulator = process.env.FIRESTORE_EMULATOR_HOST;
    const base = emulator
        ? `http://${emulator}`
        : 'https://firestore.googleapis.com';
    const text = await fetchText(
        `${base}/v1/projects/${project}/databases/(default)/documents/${collection}/${encodeURIComponent(id)}`,
    );
    if (text === undefined) return undefined;
    try {
        const parsed: unknown = JSON.parse(text);
        return isFirestoreRestDocument(parsed) ? parsed : undefined;
    } catch {
        return undefined;
    }
}

/**
 * A public gallery answering to this vanity path, current name or superseded
 * one. Unauthenticated, so the rules decide: a private gallery's path returns
 * nothing, which is the same answer a visitor would get.
 */
async function fetchGalleryByPath(
    segment: string,
): Promise<FirestoreRestDocument | undefined> {
    const folded = foldGalleryPath(segment);
    for (const clause of [
        equals('path', folded),
        arrayContains('pathAliases', folded),
    ]) {
        const found = await runQuery('galleries', {
            filters: [clause, equals('public', true)],
            limit: 1,
        });
        const first = found?.[0];
        if (first !== undefined) return first;
    }
    return undefined;
}

/**
 * What was last found for a target. The CDN keys its copy on the whole URL, so
 * a link carrying a tracking parameter (`fbclid` differs on every click) always
 * reaches this function; the answer never depends on the query, so it is kept
 * here by path and such a visit costs no read.
 */
const metaCache = new Map<string, { meta: PreviewMeta; fetched: number }>();

async function getMeta(
    target: PreviewTarget,
    origin: string,
): Promise<PreviewMeta | undefined> {
    const key = `${target.kind}/${target.id}/${target.locales.join('+')}`;
    const held = metaCache.get(key);
    if (held !== undefined && Date.now() - held.fetched < META_TTL_MS)
        return held.meta;
    let meta: PreviewMeta | undefined;
    try {
        meta = await resolveMeta(target, origin);
    } catch (error) {
        // A link must open whatever went wrong finding its title.
        console.error(`No preview for ${key}`, error);
        return undefined;
    }
    metaCache.delete(key);
    // Only a found title is kept: a miss may be a lookup that failed.
    if (meta !== undefined) {
        metaCache.set(key, { meta, fetched: Date.now() });
        // A Map keeps insertion order, so the first key is the oldest.
        const oldest = metaCache.keys().next().value;
        if (metaCache.size > META_CACHE_SIZE && oldest !== undefined)
            metaCache.delete(oldest);
    }
    return meta;
}

/** The preview metadata for a target, or undefined to serve the plain shell. */
async function resolveMeta(
    target: PreviewTarget,
    origin: string,
): Promise<PreviewMeta | undefined> {
    const languages = target.locales.flatMap(
        (locale) => locale.split('-')[0] ?? [],
    );
    const localePrefix =
        target.locales.length > 0 ? `/${target.locales.join('+')}` : '';
    const url = `${origin}${localePrefix}/${target.kind}/${encodeURIComponent(target.id)}`;

    if (target.kind === 'project') {
        if (target.id.startsWith(ExamplePrefix)) {
            const wp = await fetchText(
                `${origin}/examples/${encodeURIComponent(target.id.substring(ExamplePrefix.length))}.wp`,
            );
            // A hosting SPA fallback can serve HTML with a 200; mirror getExample's guard.
            if (wp === undefined || wp.trimStart().startsWith('<'))
                return undefined;
            const raw = parseWpProjectName(wp);
            if (raw === undefined) return undefined;
            return { title: resolveMultilingualName(raw, languages), url };
        }
        const doc = await fetchFirestoreDoc('projects', target.id);
        if (doc === undefined) return undefined;
        const raw = getStringField(doc, 'name');
        if (raw === undefined || raw.trim().length === 0) return undefined;
        return { title: resolveMultilingualName(raw.trim(), languages), url };
    }

    const example = ExampleGalleries[target.id];
    if (example !== undefined) {
        let name = example.name;
        let description = example.description;
        const primary = target.locales[0];
        if (primary !== undefined && primary !== 'en-US') {
            const galleryText = await getLocaleGalleryText(origin, primary);
            const localized = galleryText?.[example.localeKey];
            const localizedName = withoutAnnotations(localized?.name ?? '');
            const localizedDescription = withoutAnnotations(
                localized?.description ?? '',
            );
            if (localizedName.length > 0) name = localizedName;
            if (localizedDescription.length > 0)
                description = localizedDescription;
        }
        return { title: name, description, url };
    }

    // By ID first, exactly as before, then by vanity path, then by a name the
    // gallery has since been renamed away from (#180). A shared vanity link
    // that unfurls with no title is the most visible way this feature could
    // fail, so the preview follows the same ladder the app does.
    const doc =
        (await fetchFirestoreDoc('galleries', target.id)) ??
        (await fetchGalleryByPath(target.id));
    if (doc === undefined) return undefined;
    const title = pickLocalizedText(
        getStringMapField(doc, 'name'),
        target.locales,
    );
    if (title === undefined) return undefined;
    // Canonical whichever name was asked for, so every share of this gallery
    // reports one URL.
    const path = getStringField(doc, 'path');
    const canonical =
        path === undefined
            ? url
            : `${origin}${localePrefix}/gallery/${encodeURIComponent(path)}`;
    return {
        title,
        description: pickLocalizedText(
            getStringMapField(doc, 'description'),
            target.locales,
        ),
        url: canonical,
    };
}

export default async function getPagePreview(
    request: Request,
    response: express.Response,
): Promise<void> {
    const origin = canonicalOrigin();
    const shell = await getShell(origin);
    if (shell === undefined) {
        // Nothing to serve yet (cold start and hosting unreachable); let the
        // CDN retry rather than emitting a broken page.
        response.status(503).set('Retry-After', '30').send('');
        return;
    }

    const target = parsePreviewPath(request.path);
    const meta =
        target === undefined ? undefined : await getMeta(target, origin);

    response.set('Content-Type', 'text/html; charset=utf-8');
    // Five minutes at the CDN, so a link many people open costs one run.
    // Tradeoffs: a project made private can keep its cached *title* (nothing
    // more) for that long, and one just made public can go that long without
    // one. Misses used to be kept for one minute, but Hosting's own header for
    // this route replaces whatever is set here (firebase.json states the same
    // value; hostingCacheConvention.test.ts holds the two together), so there
    // is one value.
    response.set('Cache-Control', 'public, max-age=0, s-maxage=300');
    response
        .status(200)
        .send(meta === undefined ? shell : injectPreviewHead(shell, meta));
}
