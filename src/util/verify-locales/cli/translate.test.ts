import { expect, test } from 'vitest';
import { dollarsFor } from '#util/verify-locales/cli/estimate.ts';
import {
    batchArguments,
    equivalentCommand,
} from '#util/verify-locales/cli/translate.ts';

const request = {
    locales: ['ja-JP'],
    flags: ['+locale:ui.edit'],
    override: true,
    jobs: 2,
};

test('a request reads back as the command that makes it', () => {
    expect(equivalentCommand(request)).toBe(
        'npm run l10n -- translate ja-JP +locale:ui.edit --jobs 2 --override',
    );
});

test('a request becomes the batch runner arguments', () => {
    expect(batchArguments(request)).toEqual([
        'override',
        '--jobs',
        '2',
        'ja-JP',
        '+locale:ui.edit',
    ]);
    expect(
        batchArguments({ ...request, override: false, jobs: undefined })[0],
    ).toBe('translate');
});

test('the estimate grows with the text and is zero for none', () => {
    expect(dollarsFor({ strings: 0, characters: 0 })).toBe(0);
    const small = dollarsFor({ strings: 1, characters: 1_000 }) ?? 0;
    const large = dollarsFor({ strings: 1, characters: 100_000 }) ?? 0;
    expect(large).toBeCloseTo(small * 100);
});
