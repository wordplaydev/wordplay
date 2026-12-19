import { readFileSync } from 'fs';
import { resolve } from 'path';
import { expect, test } from 'vitest';
import IsolatedTests from './isolatedTests';
import SweepTests, { SweepMarker, SweepTriggers } from './sweepTests';
import testFilesUnder, { RepoRoot, repoRelative } from './testFiles';
import { SweepPattern } from './verify-locales/cli/hook';

/**
 * Guard for the `sweep` project in vitest.config.ts, in the shape
 * testIsolationConvention.test.ts already uses: the project is exactly the files
 * that declare `@sweep`. A listed file with no marker is one whose reason was
 * never written down; a marked file that isn't listed is one nobody runs, and
 * its symptom is silence rather than a failure.
 */

/** Skipped because this file names the marker in its own source, and so always matches itself. */
const Self = 'src/util/sweepConvention.test.ts';

test('the sweep project is exactly the test files that declare @sweep', () => {
    const marked = testFilesUnder(resolve(RepoRoot, 'src'))
        .filter((path) => SweepMarker.test(readFileSync(path, 'utf-8')))
        .map(repoRelative)
        .filter((path) => path !== Self)
        .sort();
    expect(
        marked,
        `The files declaring "@sweep <corpus root> <reason>" and the list in src/util/sweepTests.ts disagree. A sweep must do both: the list is what vitest.config.ts reads, and the marker is where the reason lives. Note that a listed file does NOT run in "npm run test:run" — if what you wrote is a test of code rather than of the corpus, take it out of both.`,
    ).toEqual([...SweepTests].sort());
});

test('no test file is both isolated and swept', () => {
    // Two projects can't own one file: it would run twice, and the sweep project
    // is unisolated, so a mocking file listed here would leak its mock.
    expect(
        SweepTests.filter((path) => IsolatedTests.includes(path)),
        'These files are in both src/util/isolatedTests.ts and src/util/sweepTests.ts.',
    ).toEqual([]);
});

test('the pre-commit hook runs the sweep for every corpus it verifies', () => {
    // Taking the sweeps out of the default run is only safe because staging their
    // corpus runs them. The hook's rule is SweepPattern, built from SweepTriggers;
    // the shell script only decides whether to start Node at all, so it must let
    // through every path a trigger matches, or that sweep is unreachable until CI.
    const hook = readFileSync(
        resolve(RepoRoot, '.githooks/pre-commit'),
        'utf-8',
    );
    expect(hook).toContain('cli/main.ts hook --precommit');
    const guard = /grep -qE '([^']+)'/.exec(hook)?.[1];
    expect(guard, 'The hook no longer has a cheap path guard.').toBeDefined();
    const pattern = new RegExp(guard ?? '$^');
    const examples = [
        'static/examples/Adventure.wp',
        'static/locales/ja-JP/sections/ui.json',
        'src/locale/en-US/sections/ui.json',
        'src/util/verify-locales/start.ts',
        'src/examples/examples.ts',
        'CHANGELOG.md',
    ];
    for (const file of examples)
        expect(SweepPattern.test(file), file).toBe(true);
    expect(
        examples.filter((file) => !pattern.test(file)),
        'The shell guard in .githooks/pre-commit must let these through.',
    ).toEqual([]);
    expect(
        SweepTriggers.filter(
            (trigger) =>
                !examples.some((file) => new RegExp(`^${trigger}`).test(file)),
        ),
        'Add an example path for each trigger in src/util/sweepTests.ts.',
    ).toEqual([]);
});

/** The `scripts` block of a package.json, read without trusting its shape. */
function scriptsIn(json: string): Record<string, string> {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null || !('scripts' in parsed))
        throw new Error('package.json declares no scripts');
    const block: unknown = parsed.scripts;
    if (typeof block !== 'object' || block === null)
        throw new Error('package.json scripts is not an object');
    const scripts: Record<string, string> = {};
    for (const name of Object.keys(block)) {
        const value: unknown = Reflect.get(block, name);
        if (typeof value === 'string') scripts[name] = value;
    }
    return scripts;
}

test('the default test scripts do not run the sweep', () => {
    const scripts = scriptsIn(
        readFileSync(resolve(RepoRoot, 'package.json'), 'utf-8'),
    );
    // Named projects rather than `--project='!sweep'`: vitest supports the
    // negation, but a leading `!` in a package.json script quotes differently on
    // sh and cmd.exe, and this repo already reaches for run-script-os when a
    // script has to be platform-aware.
    expect(scripts['test']).toBe('vitest --project=fast --project=isolated');
    expect(scripts['test:run']).toBe(
        'vitest run --project=fast --project=isolated',
    );
    expect(scripts['test:sweep']).toBe('vitest run --project=sweep');
});
