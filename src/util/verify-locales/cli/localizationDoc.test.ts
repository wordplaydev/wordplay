import fs from 'node:fs';
import { expect, test } from 'vitest';
import { DocPath, localizationDoc } from '#util/verify-locales/cli/doc.ts';

/** The reference is generated from the command and check tables, so it goes
 *  stale the moment one of them changes; the EMAILS.md check, for this file. */
test('LOCALIZATION.md matches the command and check tables', async () => {
    expect(
        fs.readFileSync(DocPath, 'utf8'),
        'LOCALIZATION.md is out of date — run `npm run l10n-doc`',
    ).toBe(await localizationDoc());
});
