import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { Checks } from '#util/verify-locales/checks.ts';

/** A registered check nothing reports under explains a problem no run can
 *  find; TypeScript already refuses the other direction, an unregistered id. */
test('every registered check is reported by something', () => {
    const dir = 'src/util/verify-locales';
    const source = fs
        .readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
        .map((file) => fs.readFileSync(path.join(dir, file), 'utf8'))
        .join('\n');
    const unused = Object.keys(Checks).filter(
        (id) => id !== 'other' && !source.includes(`check('${id}')`),
    );
    expect(
        unused,
        'Tag a report with log.check(id), or remove the entry.',
    ).toEqual([]);
});
