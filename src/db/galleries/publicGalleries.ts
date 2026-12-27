/**
 * The approved public galleries, from the copy the CDN keeps.
 *
 * Has a dot in its path on purpose: Hosting's rule for pages matches any path
 * without one and would replace the function's own caching with `no-cache`.
 */
export const PublicGalleriesPath = '/galleries.json';

/**
 * The stored galleries as the server read them, or undefined when the copy
 * can't be had: a development server has no such route and answers with the
 * page, and the function may be down. The caller then reads them itself.
 */
export async function fetchPublicGalleries(
    get: typeof fetch = fetch,
): Promise<unknown[] | undefined> {
    try {
        const response = await get(PublicGalleriesPath, {
            signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) return undefined;
        const answer: unknown = await response.json();
        if (
            typeof answer !== 'object' ||
            answer === null ||
            !('galleries' in answer) ||
            !Array.isArray(answer.galleries)
        )
            return undefined;
        const galleries: unknown[] = answer.galleries;
        return galleries;
    } catch {
        return undefined;
    }
}
