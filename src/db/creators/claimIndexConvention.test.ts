import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { expect, test } from 'vitest';

const Functions = resolve(__dirname, '../../../functions/src');

/**
 * `claimHolders` is a copy of who holds a privilege, and it is only as good as
 * the writers that keep it. A claim set anywhere but `writeClaims` is one the
 * roster and the review summaries do not see until the weekly repair.
 */
test('only claimIndex.ts sets a custom claim', () => {
    const callers = readdirSync(Functions, { recursive: true })
        .map(String)
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
        .filter((file) =>
            /\.setCustomUserClaims\(/.test(
                readFileSync(join(Functions, file), 'utf-8'),
            ),
        );
    expect(callers).toEqual(['claimIndex.ts']);
});
