/**
 * `npm run release`: the command-line Release button.
 *
 *   npm run release                         run the Release workflow on GitHub and follow it
 *   npm run release -- --bump minor         …choosing the version bump (default: auto)
 *   npm run release -- --no-translate       …skipping the paid translation step
 *   npm run release -- --local              do the same work here instead, with your own
 *                                           ANTHROPIC_API_KEY and gh login (the fallback when
 *                                           the workflow's translation fails)
 *   npm run release -- --local --dry-run    …and stop before pushing anything
 *
 * Either way the result is a release pull request into main for a person to
 * review and merge; merging it is what deploys.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { DevBranch, ReleaseBranch } from './branches';

const Workflow = 'release.yml';

function gh(...args: string[]): string {
    return execFileSync('gh', args, { encoding: 'utf8' }).trim();
}

function sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function remote(args: string[]): Promise<number> {
    let bump = 'auto';
    let translate = 'true';
    for (let index = 0; index < args.length; index++) {
        if (args[index] === '--bump') bump = args[++index] ?? 'auto';
        else if (args[index] === '--no-translate') translate = 'false';
        else if (args[index] === '--dry-run') {
            console.error('--dry-run only applies to --local.');
            return 1;
        } else {
            console.error(`Unknown argument "${args[index]}".`);
            return 1;
        }
    }

    const started = new Date();
    gh(
        'workflow',
        'run',
        Workflow,
        '--ref',
        DevBranch,
        '-f',
        `bump=${bump}`,
        '-f',
        `translate=${translate}`,
    );
    console.log(`Started the Release workflow on ${DevBranch}.`);

    // A dispatch returns no run id, so find the run it created.
    let id = '';
    for (let attempt = 0; attempt < 30 && id === ''; attempt++) {
        await sleep(2000);
        id = gh(
            'run',
            'list',
            '--workflow',
            Workflow,
            '--event',
            'workflow_dispatch',
            '--limit',
            '1',
            '--json',
            'databaseId,createdAt',
            '--jq',
            `.[] | select(.createdAt >= "${started.toISOString().slice(0, 19)}") | .databaseId`,
        );
    }
    if (id === '') {
        console.error(
            'Could not find the run. Open Actions → Release on GitHub to follow it.',
        );
        return 1;
    }

    const watched = spawnSync('gh', ['run', 'watch', id, '--exit-status'], {
        stdio: 'inherit',
    });
    if (watched.status !== 0) {
        console.error(
            `The Release workflow failed: gh run view ${id} --log-failed`,
        );
        return watched.status ?? 1;
    }
    const url = gh(
        'pr',
        'list',
        '--head',
        ReleaseBranch,
        '--state',
        'open',
        '--json',
        'url',
        '--jq',
        '.[0].url // empty',
    );
    console.log(
        url === ''
            ? 'The workflow finished, but no release pull request is open.'
            : `Review and merge the release pull request: ${url}`,
    );
    return 0;
}

const args = process.argv.slice(2);
if (args.includes('--local')) {
    const result = spawnSync(
        'npx',
        [
            'tsx',
            'scripts/release/prepare.ts',
            ...args.filter((arg) => arg !== '--local'),
        ],
        { stdio: 'inherit' },
    );
    process.exit(result.status ?? 1);
} else process.exit(await remote(args));
