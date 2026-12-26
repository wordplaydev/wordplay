import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { expect, test } from 'vitest';

/**
 * An import that names only types is written `import type { A, B }`, never
 * `import { type A, type B }`.
 *
 * The two read alike and the second is kept by the build as a real import of
 * the module, with everything that module imports: `verbatimModuleSyntax`
 * erases the names and leaves the statement. One of these in `Database.ts`
 * named three types from the sign-in SDK and put that SDK in what every page
 * loads, with the import budgets, which count it as erased, all passing.
 */
function sourceFilesUnder(directory: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(directory)) {
        const path = join(directory, entry);
        if (statSync(path).isDirectory()) found.push(...sourceFilesUnder(path));
        else if (entry.endsWith('.ts') || entry.endsWith('.svelte'))
            found.push(path);
    }
    return found;
}

/** Every clause of a file's imports whose names are all marked `type`. */
export function typeOnlyClauses(source: string): string[] {
    const clauses: string[] = [];
    for (const match of source.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g,
    )) {
        const names = (match[1] ?? '')
            .split(',')
            .map((name) => name.trim())
            .filter((name) => name.length > 0);
        if (names.length > 0 && names.every((name) => name.startsWith('type ')))
            clauses.push(match[0].replace(/\s+/g, ' '));
    }
    return clauses;
}

test('the pattern finds the one shape and leaves the others', () => {
    expect(typeOnlyClauses("import { type A, type B } from 'x';")).toHaveLength(
        1,
    );
    expect(typeOnlyClauses("import type { A, B } from 'x';")).toEqual([]);
    expect(typeOnlyClauses("import { a, type B } from 'x';")).toEqual([]);
});

test('no import names only types without being a type import', () => {
    const offenders = sourceFilesUnder('src')
        // This file spells the shape out in order to refuse it, and the
        // graph reader's test checks that it is counted as erased.
        .filter(
            (file) =>
                !file.endsWith('typeImportConvention.test.ts') &&
                !file.endsWith('importGraph.test.ts'),
        )
        .flatMap((file) =>
            typeOnlyClauses(readFileSync(file, 'utf8')).map(
                (clause) => `${relative('.', file)}: ${clause}`,
            ),
        );
    expect(offenders).toEqual([]);
});
