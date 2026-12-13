/**
 * Keep one draft pull request from `dev` into `main` open, saying what is
 * waiting to be released and for how long, so that work merged into `dev` can't
 * sit unreleased without anyone noticing. It is never merged: pressing Release
 * closes it in favor of the release pull request (prepare.ts), and the next
 * merge into `dev` opens it again.
 *
 *   npx tsx scripts/release/nextRelease.ts
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DevBranch, MainBranch } from './branches';
import { getUnreleased } from './changelog';
import { pendingMerges } from './pending';

function run(command: string, ...args: string[]): string {
    return execFileSync(command, args, {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    }).trim();
}

function main(): void {
    run('git', 'fetch', 'origin', DevBranch, MainBranch);
    const range = `origin/${MainBranch}..origin/${DevBranch}`;
    const commits = run(
        'git',
        'log',
        '--first-parent',
        '--format=%cI %P',
        range,
    )
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => {
            const [date = '', ...parents] = line.split(' ');
            return { date, parents };
        });
    const merges = pendingMerges(commits, (hash) => {
        try {
            run(
                'git',
                'merge-base',
                '--is-ancestor',
                hash,
                `origin/${MainBranch}`,
            );
            return true;
        } catch {
            return false;
        }
    });
    const existing = run(
        'gh',
        'pr',
        'list',
        '--head',
        DevBranch,
        '--base',
        MainBranch,
        '--state',
        'open',
        '--json',
        'number',
        '--jq',
        '.[0].number // empty',
    );

    if (merges.length === 0) {
        if (existing !== '')
            run(
                'gh',
                'pr',
                'close',
                existing,
                '--comment',
                'Nothing is waiting to be released.',
            );
        return;
    }

    const oldest = new Date(merges.at(-1)?.date ?? Date.now());
    const days = Math.floor((Date.now() - oldest.getTime()) / 86_400_000);
    const entries =
        getUnreleased(run('git', 'show', `origin/${DevBranch}:CHANGELOG.md`))
            ?.entries ?? [];
    const title = `Next release: ${merges.length} merge${merges.length === 1 ? '' : 's'}, oldest ${days} day${days === 1 ? '' : 's'} ago`;
    const body = [
        `**Don't merge this.** It shows what is on \`${DevBranch}\` and not yet in production. To release it, run the **Release** workflow (Actions → Release → Run workflow), or \`npm run release\`. That translates everything waiting, dates the changelog and opens the release pull request, which closes this one.`,
        '',
        '## Unreleased changelog entries',
        '',
        ...(entries.length > 0
            ? entries
            : [
                  'None yet. A release needs at least one entry under "## Unreleased" in CHANGELOG.md to date.',
              ]),
    ].join('\n');
    const bodyFile = path.join(os.tmpdir(), 'next-release.md');
    fs.writeFileSync(bodyFile, body);

    if (existing === '')
        run(
            'gh',
            'pr',
            'create',
            '--draft',
            '--base',
            MainBranch,
            '--head',
            DevBranch,
            '--title',
            title,
            '--body-file',
            bodyFile,
        );
    else
        run(
            'gh',
            'pr',
            'edit',
            existing,
            '--title',
            title,
            '--body-file',
            bodyFile,
        );
}

main();
