import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

/**
 * firebase.json can hold no comment, so the reasons for its cache rules are
 * here. A page is never served from a cache: Hosting keeps only the current
 * release, and a page cached for the default hour names chunks a deploy has
 * deleted. The rule for pages matches any path without a dot, which also
 * matches the routes two functions answer, and Hosting's header replaces the
 * function's own. So each of those routes has a later rule (the last match
 * wins) that states what the function sends.
 */
const Hosting = z.object({
    hosting: z.object({
        headers: z.array(
            z.object({
                source: z.string().optional(),
                regex: z.string().optional(),
                headers: z.array(
                    z.object({ key: z.string(), value: z.string() }),
                ),
            }),
        ),
        rewrites: z.array(
            z.object({
                source: z.string().optional(),
                regex: z.string().optional(),
            }),
        ),
    }),
});

const { headers, rewrites } = Hosting.parse(
    JSON.parse(readFileSync('firebase.json', 'utf8')),
).hosting;

function cacheOf(rule: (typeof headers)[number] | undefined) {
    return rule?.headers.find((header) => header.key === 'Cache-Control')
        ?.value;
}

const pages = headers.findIndex((rule) => rule.regex === '^[^.]*$');

describe('how Hosting caches', () => {
    test('a page is always asked for again', () => {
        expect(cacheOf(headers[pages])).toBe('no-cache');
        expect(
            cacheOf(headers.find((rule) => rule.source === '**/*.html')),
        ).toBe('no-cache');
        for (const path of ['/', '/en-US', '/en-US/projects', '/about'])
            expect(new RegExp('^[^.]*$').test(path)).toBe(true);
        // Nothing built to be kept is caught by it.
        for (const path of [
            '/_app/immutable/chunks/a.js',
            '/locales/en-US/en-US.json',
            '/updates.json',
        ])
            expect(new RegExp('^[^.]*$').test(path)).toBe(false);
    });

    test('a route a function answers keeps the function’s own caching', () => {
        const preview = rewrites.find((rule) =>
            rule.regex?.includes('project|gallery'),
        )?.regex;
        expect(preview).toBeDefined();
        const restored: [number, string | undefined, string][] = [
            [
                headers.findIndex((rule) => rule.regex === preview),
                'functions/src/getPagePreview.ts',
            ],
            [
                headers.findIndex(
                    (rule) => rule.source === '/function/getWebpage',
                ),
                'functions/src/getWebpage.ts',
            ],
        ].map(([index, file]): [number, string | undefined, string] => [
            Number(index),
            cacheOf(headers[Number(index)]),
            readFileSync(String(file), 'utf8'),
        ]);
        for (const [index, value, source] of restored) {
            // After the rule for pages, or that rule's answer stands.
            expect(index).toBeGreaterThan(pages);
            expect(value).toBeDefined();
            expect(source).toContain(`'${value}'`);
        }
    });
});
