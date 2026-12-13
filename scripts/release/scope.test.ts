import { describe, expect, test } from 'vitest';
import { translationCost, translationScope } from './scope';

describe('translationScope', () => {
    test('a release that changes no translatable source buys only its changelog', () => {
        expect(
            translationScope([
                'CHANGELOG.md',
                '.github/workflows/deploy.yml',
                'src/components/editor/Editor.svelte',
            ]),
        ).toBe('changelog');
    });

    test('repairing changelog translations is changelog work', () => {
        expect(
            translationScope([
                'CHANGELOG.md',
                'static/locales/zh-CN/zh-CN-updates.json',
                'static/locales/nan-Latn-TW/nan-Latn-TW-updates.json',
            ]),
        ).toBe('changelog');
    });

    test.each([
        'static/locales/fr-FR/sections/ui.json',
        'static/locales/fr-FR/fr-FR-tutorial.json',
        'static/locales/en-US/how/blink.txt',
        'src/locale/UITexts.ts',
        'static/examples/Adventure.wp',
        'src/db/kits/sources/tunes/1.wp',
    ])('%s needs a full run', (file) => {
        expect(translationScope(['CHANGELOG.md', file])).toBe('everything');
    });
});

describe('translationCost', () => {
    test('reads only the closing usage section, without color', () => {
        const output = [
            '\u001B[2m· Estimated cost: $0.07\u001B[22m',
            '  \u001B[36m✓ zh-TW (54s)\u001B[39m',
            '\u001B[1m▸ API usage\u001B[22m',
            '  \u001B[2m· claude-sonnet-5-5: 320 requests, 1.8M in (82% cached), 175k out ≈ $2.78\u001B[22m',
            '  \u001B[2m· Estimated cost: $2.78\u001B[22m',
            '\u001B[1m▸ Summary: 0 problems\u001B[22m',
        ].join('\n');
        expect(translationCost(output)).toEqual([
            'claude-sonnet-5-5: 320 requests, 1.8M in (82% cached), 175k out ≈ $2.78',
            'Estimated cost: $2.78',
        ]);
    });

    test('a run that bought nothing reports nothing', () => {
        expect(translationCost('▸ Summary: 0 problems')).toEqual([]);
    });
});
