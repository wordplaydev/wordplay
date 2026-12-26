import { StaticVersions } from '#db/locales/localeAssets.generated.ts';
import versioned from '#db/locales/versioned.ts';
import { readFileSync } from 'fs';
import { expect, test } from 'vitest';

/** The folders firebase.json serves for a year, beside locales and fonts. */
const Folders = ['examples', 'scripts', 'unicode', 'wasm'];

test.each(Folders)(
    'a file under /%s carries its folder’s version',
    (folder) => {
        const version = StaticVersions[folder];
        expect(version).toBeDefined();
        expect(versioned(`/${folder}/anything.txt`)).toBe(
            `/${folder}/anything.txt?v=${version}`,
        );
    },
);

test('every folder served immutable is versioned, and only those', () => {
    // A folder served for a year with no version in its addresses keeps a stale
    // file past the deploy that replaces it, and nothing would say so.
    const hosting: unknown = JSON.parse(readFileSync('firebase.json', 'utf8'));
    const immutable = [
        ...JSON.stringify(hosting).matchAll(
            /"source":"\/([a-z]+)\/\*\*","headers":\[\{"key":"Cache-Control","value":"public, max-age=31536000, immutable"/g,
        ),
    ].map((match) => match[1]);
    expect(
        immutable
            .filter((folder) => folder !== 'locales' && folder !== 'fonts')
            .sort(),
    ).toEqual(Object.keys(StaticVersions).sort());
});

test('every script the page loads names the scripts version', () => {
    const page = readFileSync('src/app.html', 'utf8');
    const scripts = [...page.matchAll(/src="(\/scripts\/[^"]+)"/g)].map(
        (match) => match[1],
    );
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts)
        expect(script).toMatch(/\?v=%wordplay\.scriptsversion%$/);
});
