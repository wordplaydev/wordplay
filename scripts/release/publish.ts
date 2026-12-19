/**
 * After a release deploys, publish it as a GitHub release: tag `v<version>` on
 * the commit that shipped, with that version's changelog section as its notes.
 * Safe to run twice, since a version that already has a release is left alone.
 *
 *   npx tsx scripts/release/publish.ts [--target <commit>] [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { getRelease } from './changelog';

function run(command: string, ...args: string[]): string {
    return execFileSync(command, args, {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

/** Whether a GitHub release with this tag exists already. */
function released(tag: string): boolean {
    try {
        execFileSync('gh', ['release', 'view', tag], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

function main(): void {
    const args = process.argv.slice(2);
    const at = args.indexOf('--target');
    const target = run(
        'git',
        'rev-parse',
        at < 0 ? 'HEAD' : (args[at + 1] ?? ''),
    );
    const dryRun = args.includes('--dry-run');

    const { version } = z
        .object({ version: z.string() })
        .parse(JSON.parse(run('git', 'show', `${target}:package.json`)));
    const tag = `v${version}`;
    if (released(tag)) {
        console.log(`${tag} is already published.`);
        return;
    }

    const section = getRelease(
        run('git', 'show', `${target}:CHANGELOG.md`),
        version,
    );
    if (section === undefined) {
        console.log(
            `CHANGELOG.md has no section for ${version}, so nothing to publish.`,
        );
        return;
    }
    const notes = `${section}\n\nRead these notes in your language on the [Updates](https://wordplay.dev/updates) page.\n`;
    const title = `Wordplay ${version}`;

    if (dryRun) {
        console.log(
            `Would publish ${tag} on ${target} as "${title}":\n\n${notes}`,
        );
        return;
    }
    const file = path.join(os.tmpdir(), `release-${version}.md`);
    fs.writeFileSync(file, notes);
    run(
        'gh',
        'release',
        'create',
        tag,
        '--target',
        target,
        '--title',
        title,
        '--notes-file',
        file,
    );
    console.log(`Published ${tag}.`);
}

main();
