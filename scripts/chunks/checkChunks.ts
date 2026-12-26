/**
 * After a build, refuse one whose every page loads something meant to wait.
 * Run by `npm run build`, so a pull request's browser job fails on it.
 */
import { readFileSync } from 'node:fs';
import { eagerOffenders } from './chunkCheck';
import { ChunkReportPath, type ReportedChunk } from './chunkReport';

const chunks: ReportedChunk[] = JSON.parse(
    readFileSync(ChunkReportPath, 'utf8'),
);
const offenders = eagerOffenders(chunks);
for (const offender of offenders) console.error(`✗ ${offender}`);
if (offenders.length > 0) {
    console.error(
        'Find the import that is not behind an `import()`. One that names only types must be written `import type`.',
    );
    process.exit(1);
}
console.log('Nothing meant to be lazy is in what every page loads.');
