import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import IsolatedTests from './src/util/isolatedTests.ts';
import SweepTests from './src/util/sweepTests.ts';
import viteConfig from './vite.config.js';

// Rules tests need the Firestore emulator; run them via `npm run test:rules`.
// `functions/lib` is tsc output, so without it every functions test also runs
// from a compiled copy that tsc never prunes — passing against code that no
// longer exists. Vitest's own defaults are only node_modules and .git, so build
// output is not otherwise excluded.
const Exclude = [
    ...configDefaults.exclude,
    'tests/end2end/*',
    'tests/rules/*',
    // The contact-sheet capture is a Playwright spec run by hand from its own
    // config (playwright.contactsheet.config.ts); it is named `.spec.ts` like
    // the e2e specs, so vitest would otherwise collect it and fail on
    // `test.use`.
    'tests/contactsheet/*',
    'functions/lib/**',
    // A worktree under .claude is another whole copy of the repository, and its
    // tests, browser specs included, were collected as this one's.
    '.claude/**',
];

// Populate the conflict-resolution registry before any test runs.
// The registration file imports node classes whose own imports
// form a cycle with the conflict files, so it must load after the
// module graph settles — not via direct import from conflicts.
const SetupFiles = ['./src/conflicts/registerTypeResolutions.ts'];

// Threads spin up faster than the default forks pool, and these are
// pure node-env, logic-only tests with no native-process needs.
const Pool = 'threads';

export default mergeConfig(
    viteConfig,
    defineConfig({
        test: {
            // Report-only coverage of the language and its API (`npm run test:coverage`); no
            // thresholds, since the number is for finding untested branches, not for gating.
            coverage: {
                provider: 'v8',
                reporter: ['text-summary', 'html', 'json-summary'],
                reportsDirectory: './coverage',
                include: [
                    'src/nodes/**',
                    'src/basis/**',
                    'src/runtime/**',
                    'src/values/**',
                    'src/parser/**',
                    'src/input/**',
                    'src/output/**',
                    'src/conflicts/**',
                ],
                exclude: ['**/*.test.ts'],
            },
            // Isolation is what made this suite the long pole in CI: re-running the setup file's
            // 350-module graph, and rebuilding a Basis whose cache is module state, once per test
            // file put ~38% of all CPU into imports rather than tests. Unisolating more than halves
            // total CPU. The few files that can't share a graph — see src/util/isolatedTests.ts —
            // keep isolation, and nothing else pays for them.
            projects: [
                {
                    extends: true,
                    test: {
                        name: 'fast',
                        exclude: [...Exclude, ...IsolatedTests, ...SweepTests],
                        setupFiles: SetupFiles,
                        pool: Pool,
                        isolate: false,
                    },
                },
                {
                    extends: true,
                    test: {
                        name: 'isolated',
                        include: IsolatedTests,
                        exclude: Exclude,
                        setupFiles: SetupFiles,
                        pool: Pool,
                        isolate: true,
                    },
                },
                {
                    // Corpus verification: five files re-deriving static/examples
                    // and static/locales, which were 172 of the suite's 318
                    // CPU-seconds and one of which was the entire wall clock —
                    // running from t=2.4s to t=76.7s while every other file
                    // finished by t=55.8s. Nothing here can be broken by an
                    // ordinary source edit, so it is out of `npm run test:run`
                    // and gated instead on the commits that touch the data: the
                    // pre-commit hook, and its own CI job. See
                    // src/util/sweepTests.ts for the criterion and for the slow
                    // files deliberately left out. Unisolated for the same reason
                    // `fast` is: none of these mock, and they all want one Basis
                    // cache rather than 31 rebuilt per file.
                    extends: true,
                    test: {
                        name: 'sweep',
                        include: SweepTests,
                        exclude: Exclude,
                        setupFiles: SetupFiles,
                        pool: Pool,
                        isolate: false,
                    },
                },
            ],
        },
    }),
);
