import { readFileSync } from 'fs';
import { expect, test } from 'vitest';
import { fetchPublicGalleries, PublicGalleriesPath } from './publicGalleries';

const answering = (body: string, status = 200): typeof fetch =>
    (async () => new Response(body, { status })) satisfies typeof fetch;

test('the galleries come back as stored', async () => {
    expect(
        await fetchPublicGalleries(answering('{"galleries":[{"id":"a"}]}')),
    ).toEqual([{ id: 'a' }]);
});

test('anything that is not the list is no answer, so the page reads them itself', async () => {
    // A development server answers an unknown path with the page.
    expect(
        await fetchPublicGalleries(answering('<!doctype html>')),
    ).toBeUndefined();
    expect(await fetchPublicGalleries(answering('{}', 503))).toBeUndefined();
    expect(await fetchPublicGalleries(answering('{"galleries":3}'))).toBe(
        undefined,
    );
    expect(
        await fetchPublicGalleries(async () => {
            throw new Error('offline');
        }),
    ).toBeUndefined();
});

test('Hosting sends the path to the function, and no page rule catches it', () => {
    const hosting = readFileSync('firebase.json', 'utf8');
    expect(hosting).toContain(`"source": "${PublicGalleriesPath}"`);
    // The rule that makes every page `no-cache` matches a path with no dot.
    expect(/^[^.]*$/.test(PublicGalleriesPath)).toBe(false);
});
