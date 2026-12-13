/**
 * After a release deploys, merge `main` back into `dev`, so the next release
 * starts from what shipped: its translations, its dated changelog, its version.
 *
 * CHANGELOG.md is resolved here rather than by git, because a clean textual
 * merge files entries `dev` gained during the review under the version that
 * just shipped (see `rebaseUnreleased`). Any other conflict is a person's to
 * resolve, so the merge is abandoned and a `main` → `dev` pull request opened.
 *
 *   npx tsx scripts/release/syncDev.ts
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { DevBranch, MainBranch } from './branches';
import { rebaseUnreleased } from './changelog';

function git(...args: string[]): string {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/** Run git, reporting whether it succeeded rather than throwing. */
function tryGit(...args: string[]): boolean {
    try {
        execFileSync('git', args, { stdio: 'inherit' });
        return true;
    } catch {
        return false;
    }
}

function show(ref: string, file: string): string {
    return execFileSync('git', ['show', `${ref}:${file}`], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    });
}

function openPullRequest(): void {
    const existing = execFileSync(
        'gh',
        [
            'pr',
            'list',
            '--head',
            MainBranch,
            '--base',
            DevBranch,
            '--state',
            'open',
            '--json',
            'url',
            '--jq',
            '.[0].url // empty',
        ],
        { encoding: 'utf8' },
    ).trim();
    if (existing !== '') {
        console.log(
            `Merging ${MainBranch} into ${DevBranch} needs a person: ${existing}`,
        );
        return;
    }
    const url = execFileSync(
        'gh',
        [
            'pr',
            'create',
            '--base',
            DevBranch,
            '--head',
            MainBranch,
            '--title',
            `Merge the release back into ${DevBranch}`,
            '--body',
            `The release merged into \`${MainBranch}\`, but merging it back into \`${DevBranch}\` conflicted somewhere other than CHANGELOG.md. Resolve the conflict, keeping \`${DevBranch}\`'s Unreleased entries, and merge with a merge commit.`,
        ],
        { encoding: 'utf8' },
    ).trim();
    console.log(
        `Merging ${MainBranch} into ${DevBranch} needs a person: ${url}`,
    );
}

/** Merge, resolving CHANGELOG.md; false when something else conflicted. */
function merge(): boolean {
    git('fetch', 'origin', DevBranch, MainBranch);
    git('switch', '-C', DevBranch, `origin/${DevBranch}`);
    const devChangelog = show(`origin/${DevBranch}`, 'CHANGELOG.md');
    const mainChangelog = show(`origin/${MainBranch}`, 'CHANGELOG.md');

    // --no-commit so CHANGELOG.md can be resolved before the merge is recorded,
    // whether git found it conflicted or merged it "cleanly".
    tryGit('merge', '--no-ff', '--no-commit', `origin/${MainBranch}`);
    fs.writeFileSync(
        'CHANGELOG.md',
        rebaseUnreleased(mainChangelog, devChangelog),
    );
    git('add', 'CHANGELOG.md');

    if (git('diff', '--name-only', '--diff-filter=U') !== '') {
        tryGit('merge', '--abort');
        return false;
    }
    // --no-verify: both sides were checked by their own pull requests.
    git(
        'commit',
        '--no-verify',
        '--no-edit',
        '-m',
        `Merge ${MainBranch} into ${DevBranch} after the release`,
    );
    return true;
}

function main(): void {
    git('fetch', 'origin', DevBranch, MainBranch);
    if (
        git(
            'rev-list',
            '--count',
            `origin/${DevBranch}..origin/${MainBranch}`,
        ) === '0'
    ) {
        console.log(`${DevBranch} already has everything in ${MainBranch}.`);
        return;
    }
    // Two tries: a pull request can merge into dev between the fetch and the push.
    for (let attempt = 0; attempt < 2; attempt++) {
        if (!merge()) {
            openPullRequest();
            return;
        }
        if (tryGit('push', 'origin', DevBranch)) {
            console.log(`Merged ${MainBranch} into ${DevBranch}.`);
            return;
        }
    }
    openPullRequest();
}

main();
