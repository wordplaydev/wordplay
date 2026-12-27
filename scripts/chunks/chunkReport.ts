import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Plugin } from 'vite';

/** Where the report is written: beside the build's other intermediate output. */
export const ChunkReportPath = '.svelte-kit/chunk-report.json';

/** One built file: the source modules in it and the files it loads with it. */
export type ReportedChunk = {
    file: string;
    modules: string[];
    imports: string[];
    dynamicImports: string[];
};

/**
 * Write down which source modules ended up in which built file, and which
 * built files each loads at once.
 *
 * The import budgets in `importGraph.test.ts` read source, and a bundler is
 * free to put a module a page needs in the same file as one it does not. Only
 * the built output says what a visitor downloads, so the check that reads this
 * report is what holds the build to the budgets' intent.
 */
export default function chunkReport(): Plugin {
    return {
        name: 'wordplay-chunk-report',
        apply: 'build',
        generateBundle(_options, bundle) {
            const chunks: ReportedChunk[] = [];
            for (const output of Object.values(bundle)) {
                if (output.type !== 'chunk') continue;
                chunks.push({
                    file: output.fileName,
                    modules: output.moduleIds.map((id) =>
                        id.replace(`${process.cwd()}/`, ''),
                    ),
                    imports: output.imports,
                    dynamicImports: output.dynamicImports,
                });
            }
            // The server build has no `_app/immutable` entry and is not what a
            // visitor downloads.
            if (!chunks.some((chunk) => chunk.file.includes('entry/start')))
                return;
            mkdirSync(dirname(ChunkReportPath), { recursive: true });
            writeFileSync(ChunkReportPath, JSON.stringify(chunks));
        },
    };
}
