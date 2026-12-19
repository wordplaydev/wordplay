/**
 * Prepare a release: cut `release` from `dev`, date the CHANGELOG, bump the
 * version, buy every translation waiting on `dev`, and open (or update) the
 * release pull request into `main` for a person to review, repair and merge.
 *
 * The one implementation behind both the Release workflow (release.yml) and
 * `npm run release -- --local`, so the button and the command can't disagree.
 *
 *   npx tsx scripts/release/prepare.ts [--bump auto|patch|minor|major]
 *                                      [--dry-run] [--no-translate]
 *
 * --dry-run stops before pushing, leaving the commits on a local `release`
 * branch to inspect. --no-translate skips the paid step, for an urgent release
 * or one whose translations were bought by hand: what is new then shows in
 * English until a later release buys it. Translation failures don't stop the
 * run: the pull request opens anyway, and its strict locale check says what
 * still needs repair, since that is what a person reviewing it is for.
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { DevBranch, MainBranch, ReleaseBranch } from './branches';
import {
    getUnreleased,
    inferBump,
    isBump,
    isNewer,
    nextVersion,
    stampChangelog,
    withVersion,
    type Bump,
} from './changelog';
import { translationCost, translationScope } from './scope';

/** Releases are dated where the project's maintainers are, as the changelog
 *  always has been, not in the runner's UTC. */
const TimeZone = 'America/Los_Angeles';

function git(...args: string[]): string {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function gh(...args: string[]): string {
    return execFileSync('gh', args, { encoding: 'utf8' }).trim();
}

/** Run a command, streaming its output, and hand back what it printed. */
function run(
    command: string,
    args: string[],
    env: NodeJS.ProcessEnv = {},
): Promise<{ status: number; output: string }> {
    console.log(`\n▸ ${command} ${args.join(' ')}`);
    return new Promise((resolve) => {
        const child = spawn(command, args, {
            env: { ...process.env, ...env },
            stdio: ['inherit', 'pipe', 'pipe'],
        });
        let output = '';
        const take = (chunk: Buffer, to: NodeJS.WriteStream) => {
            output += chunk.toString();
            to.write(chunk);
        };
        child.stdout.on('data', (chunk: Buffer) => take(chunk, process.stdout));
        child.stderr.on('data', (chunk: Buffer) => take(chunk, process.stderr));
        child.on('close', (status) => resolve({ status: status ?? 1, output }));
    });
}

function today(): string {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone: TimeZone }).format(
        new Date(),
    );
}

function parseArguments(argv: string[]): {
    bump: Bump | 'auto';
    dryRun: boolean;
    translate: boolean;
} {
    let bump: Bump | 'auto' = 'auto';
    let dryRun = false;
    let translate = true;
    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === '--dry-run') dryRun = true;
        else if (arg === '--no-translate') translate = false;
        else if (arg === '--bump') {
            const value = argv[++index] ?? '';
            if (value !== 'auto' && !isBump(value))
                throw new Error(`--bump takes auto, patch, minor or major.`);
            bump = value;
        } else throw new Error(`Unknown argument "${arg}".`);
    }
    return { bump, dryRun, translate };
}

async function main(): Promise<void> {
    const {
        bump: requested,
        dryRun,
        translate,
    } = parseArguments(process.argv.slice(2));

    if (git('status', '--porcelain') !== '')
        throw new Error(
            'The working tree has changes. Commit or stash them first.',
        );

    // Full history: drift marking walks it, and the merge-base with main is
    // what says what changed since the last release.
    git('fetch', 'origin', DevBranch, MainBranch);
    const ahead = Number(
        git('rev-list', '--count', `origin/${MainBranch}..origin/${DevBranch}`),
    );
    if (ahead === 0)
        throw new Error(`${DevBranch} has nothing ${MainBranch} doesn't.`);

    git('switch', '-C', ReleaseBranch, `origin/${DevBranch}`);

    // 1. Date the changelog and bump the version, first, because only dated
    // entries are translated: the updates page's entries are bought below.
    const changelog = fs.readFileSync('CHANGELOG.md', 'utf8');
    const unreleased = getUnreleased(changelog);
    if (unreleased === undefined)
        throw new Error(
            'CHANGELOG.md has nothing under "## Unreleased". A release with nothing a creator can notice is still worth making for its translations; add an entry saying so.',
        );
    const bump = requested === 'auto' ? inferBump(unreleased) : requested;
    const pkg = fs.readFileSync('package.json', 'utf8');
    const current = pkg.match(/"version": "(\d+\.\d+\.\d+)"/)?.[1];
    if (current === undefined) throw new Error('package.json has no version.');
    const version = nextVersion(current, bump);
    // A release cut before the last one was merged back into dev would number
    // itself the same as what is live, and replace a release branch under review.
    const shipped = z
        .object({ version: z.string() })
        .parse(
            JSON.parse(git('show', `origin/${MainBranch}:package.json`)),
        ).version;
    if (!isNewer(version, shipped))
        throw new Error(
            `${MainBranch} already has ${shipped}, but ${DevBranch} would release ${version}. Wait for the deploy to merge ${MainBranch} back into ${DevBranch}, then press Release again.`,
        );
    const date = today();

    fs.writeFileSync('CHANGELOG.md', stampChangelog(changelog, version, date));
    fs.writeFileSync(
        'package.json',
        withVersion(pkg, current, version, 'package'),
    );
    fs.writeFileSync(
        'package-lock.json',
        withVersion(
            fs.readFileSync('package-lock.json', 'utf8'),
            current,
            version,
            'lockfile',
        ),
    );
    git('add', 'CHANGELOG.md', 'package.json', 'package-lock.json');
    // --no-verify: the hook's checks are the release pull request's CI, which
    // runs them anyway; here they would only add minutes to every commit.
    git('commit', '--no-verify', '-m', `Release ${version}`);
    console.log(`\nReleasing ${version} (${bump}), dated ${date}.`);

    // 2. Translate. Drift is measured from the last release, not from dev,
    // which this branch was just cut from and so has no distance to.
    const fromRelease = { WORDPLAY_DRIFT_BASE: `origin/${MainBranch}` };
    const scope = translationScope(
        git(
            'diff',
            '--name-only',
            `origin/${MainBranch}...${ReleaseBranch}`,
        ).split('\n'),
    );
    let translation: string[] = [
        'Not translated: the release was started without translation. What is new shows in English until a later release buys it.',
    ];
    if (translate) {
        // Only dated entries are translated, so the updates bundle is rebuilt
        // from the changelog just stamped.
        await run('npm', ['run', 'updates']);
        let repaired = 0;
        if (scope === 'everything') {
            repaired = (await run('npm', ['run', 'locales-fix'], fromRelease))
                .status;
            // locales-fix's drift marks land in the section files; the
            // translator reads the assembly.
            await run('npm', ['run', 'locales-assemble']);
        }
        const translated = await run(
            'npm',
            [
                'run',
                'locales-translate-parallel',
                ...(scope === 'changelog' ? ['--', '+changelog'] : []),
            ],
            fromRelease,
        );
        await run('npx', [
            'prettier',
            '--write',
            'static/locales',
            'src/locale',
        ]);
        const cost = translationCost(translated.output);
        translation = [
            scope === 'changelog'
                ? `Translated the changelog only: nothing else translatable changed since \`${MainBranch}\`.`
                : `Translated everything waiting since \`${MainBranch}\`.`,
            ...(repaired === 0
                ? []
                : [
                      `⚠️ \`locales-fix\` exited ${repaired}; see the workflow log.`,
                  ]),
            ...(translated.status === 0
                ? []
                : [
                      `⚠️ Translation exited ${translated.status}; see the workflow log.`,
                  ]),
            ...(cost.length === 0
                ? ['Nothing needed buying.']
                : cost.map((line) => `- ${line}`)),
        ];
        git('add', '-A', 'static/locales', 'src/locale');
        if (git('diff', '--cached', '--name-only') !== '')
            git('commit', '--no-verify', '-m', `Translate release ${version}`);
    }

    const body = [
        `Releases \`${DevBranch}\` to production as **${version}**. Merge with a **merge commit** (not squash): \`${DevBranch}\` and \`${MainBranch}\` have to keep sharing history. Merging deploys, and then merges \`${MainBranch}\` back into \`${DevBranch}\`.`,
        '',
        `To repair something, push to the \`${ReleaseBranch}\` branch. Pressing Release again starts over from \`${DevBranch}\` and replaces this branch.`,
        '',
        '## What ships',
        '',
        ...unreleased.entries,
        '',
        '## Translation',
        '',
        ...translation,
        '',
        "The strict locale check is this pull request's `unit / locales` check.",
    ].join('\n');

    if (dryRun) {
        const file = path.join(os.tmpdir(), `release-${version}.md`);
        fs.writeFileSync(file, body);
        console.log(
            `\nDry run: the commits are on the local "${ReleaseBranch}" branch, and the pull request's text is in ${file}. Nothing was pushed.`,
        );
        return;
    }

    git('push', '--force', 'origin', ReleaseBranch);
    const bodyFile = path.join(os.tmpdir(), `release-${version}.md`);
    fs.writeFileSync(bodyFile, body);
    const title = `Release ${version}`;
    const existing = gh(
        'pr',
        'list',
        '--head',
        ReleaseBranch,
        '--base',
        MainBranch,
        '--state',
        'open',
        '--json',
        'number',
        '--jq',
        '.[0].number // empty',
    );
    let url: string;
    if (existing === '')
        url = gh(
            'pr',
            'create',
            '--base',
            MainBranch,
            '--head',
            ReleaseBranch,
            '--title',
            title,
            '--body-file',
            bodyFile,
        );
    else {
        gh('pr', 'edit', existing, '--title', title, '--body-file', bodyFile);
        url = gh('pr', 'view', existing, '--json', 'url', '--jq', '.url');
    }

    // The standing reminder has done its job.
    const reminder = gh(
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
    if (reminder !== '')
        gh('pr', 'close', reminder, '--comment', `Superseded by ${url}.`);

    console.log(`\nThe release pull request is ${url}`);
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
