import { describe, expect, test } from 'vitest';
import { eagerOffenders, loadedWith } from './chunkCheck';
import type { ReportedChunk } from './chunkReport';

const chunk = (
    file: string,
    modules: string[],
    imports: string[] = [],
    dynamicImports: string[] = [],
): ReportedChunk => ({ file, modules, imports, dynamicImports });

const Start = chunk('_app/immutable/entry/start.a.js', [], ['c/kit.js']);
const Layout = chunk(
    '_app/immutable/nodes/0.b.js',
    ['src/routes/+layout.svelte'],
    ['c/db.js'],
);
const Auth = chunk('c/auth.js', ['node_modules/@firebase/auth/dist/index.js']);

describe('what every page loads', () => {
    test('follows static imports and never dynamic ones', () => {
        const db = chunk('c/db.js', ['src/db/Database.ts'], [], ['c/auth.js']);
        const loaded = loadedWith(
            [Start, Layout, db, Auth],
            [Start.file, Layout.file],
        ).map((c) => c.file);
        expect(loaded).toContain('c/db.js');
        expect(loaded).not.toContain('c/auth.js');
    });

    test('a build whose pages wait for sign-in passes', () => {
        const db = chunk('c/db.js', ['src/db/Database.ts'], [], ['c/auth.js']);
        expect(eagerOffenders([Start, Layout, db, Auth])).toEqual([]);
    });

    test('a build where the layout reaches sign-in is refused, naming the module and the file', () => {
        const db = chunk('c/db.js', ['src/db/Database.ts'], ['c/auth.js']);
        expect(eagerOffenders([Start, Layout, db, Auth])).toEqual([
            'Every page loads the sign-in SDK: node_modules/@firebase/auth/dist/index.js is in c/auth.js.',
        ]);
    });

    test('a module merged into a file the layout loads counts too', () => {
        const merged = chunk('c/db.js', [
            'src/db/Database.ts',
            'src/runtime/Evaluator.ts',
        ]);
        expect(eagerOffenders([Start, Layout, merged])).toHaveLength(1);
    });

    test('a report with no entry is not a pass', () => {
        expect(eagerOffenders([Auth])).toHaveLength(1);
    });
});
