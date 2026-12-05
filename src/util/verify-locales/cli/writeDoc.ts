import fs from 'node:fs';
import { DocPath, localizationDoc } from '#util/verify-locales/cli/doc.ts';

fs.writeFileSync(DocPath, await localizationDoc());
console.log(`Wrote ${DocPath}.`);
