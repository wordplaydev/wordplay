/**
 * `npm run l10n`: one front door to the localization tools. With no command in
 * a terminal it is interactive; otherwise each command is documented in
 * commands.ts and runs the script it stands in front of.
 *
 * Every command's module is imported only when it runs. The status and the
 * estimate reach the whole basis, and the pre-commit hook runs this file, so a
 * static import of either would cost seconds on commits that need none of it.
 */
import '#util/verify-locales/loadEnv.ts';
import Log from '#util/verify-locales/Log.ts';
import {
    commandHelp,
    findCommand,
    overviewHelp,
    parseCommandLine,
    suggest,
    type Invocation,
} from '#util/verify-locales/cli/commands.ts';
import {
    runCommand,
    runScript,
    Scripts,
} from '#util/verify-locales/cli/run.ts';

const print = (lines: string[]) =>
    process.stdout.write(lines.join('\n') + '\n');

async function status(invocation: Invocation, log: Log): Promise<number> {
    const { getStatus } = await import('#util/verify-locales/cli/status.ts');
    const { statusLines, artifactLines } =
        await import('#util/verify-locales/cli/statusView.ts');
    const status = getStatus(invocation.positionals);
    if (typeof status === 'string') {
        log.bad(status);
        return 1;
    }
    let artifacts;
    if (invocation.options.has('artifacts')) {
        const { checkArtifacts } =
            await import('#util/verify-locales/cli/artifacts.ts');
        const { getTranslatedLocales } =
            await import('#util/verify-locales/drift.ts');
        artifacts = await checkArtifacts(['en-US', ...getTranslatedLocales()]);
    }
    if (invocation.options.has('json'))
        process.stdout.write(
            JSON.stringify({ ...status, artifacts }, null, 2) + '\n',
        );
    else print([...statusLines(status), ...artifactLines(artifacts)]);
    return 0;
}

/** The steps after declaring a string, in the order that makes them work. */
async function addString(invocation: Invocation, log: Log): Promise<number> {
    const { isAssemblyStale } =
        await import('#util/verify-locales/cli/artifacts.ts');
    const steps: {
        title: string;
        run: () => Promise<number>;
        verify?: () => string | undefined;
    }[] = [
        {
            title: 'Derive the locale schema from src/locale/*.ts (npm run create-schemas)',
            run: () => runCommand('npm', ['run', 'create-schemas']),
        },
        {
            title: 'Rebuild each locale from its sections (npm run locales-assemble)',
            run: () => runCommand('npm', ['run', 'locales-assemble']),
            verify: () =>
                isAssemblyStale('en-US')
                    ? "en-US's assembled file still doesn't match its sections."
                    : undefined,
        },
        {
            title: 'Pad every locale with $?-marked English (npm run l10n -- fix +locale)',
            run: () => runScript(Scripts.start, ['fix', '+locale']),
        },
    ];
    const count = steps.length + 1;
    for (const [index, step] of steps.entries()) {
        log.print('header', `Step ${index + 1} of ${count}: ${step.title}`);
        const code = await step.run();
        const problem =
            code !== 0 ? `It exited with ${code}.` : step.verify?.();
        if (problem !== undefined) {
            log.bad(
                `${problem} Stopping here: the steps after this one would report success and do nothing. Fix what it printed above, then run "npm run l10n -- add-string" again.`,
            );
            return 1;
        }
    }
    log.print(
        'header',
        `Step ${count} of ${count}: Translate the new strings (paid)`,
    );
    const { translate } = await import('#util/verify-locales/cli/translate.ts');
    return translate(
        log,
        { locales: [], flags: ['+locale'], override: false, jobs: undefined },
        { dryRun: false, yes: invocation.options.has('yes') },
    );
}

async function explain(invocation: Invocation, log: Log): Promise<number> {
    const { explainLines, checkListLines } =
        await import('#util/verify-locales/cli/explain.ts');
    const { isCheckId, Checks } =
        await import('#util/verify-locales/checks.ts');
    const [id] = invocation.positionals;
    if (id === undefined) {
        print(checkListLines());
        return 0;
    }
    if (!isCheckId(id)) {
        const guess = suggest(id, Object.keys(Checks));
        log.bad(
            `There's no "${id}" check.${guess === undefined ? '' : ` Did you mean "${guess}"?`}`,
        );
        print(checkListLines());
        return 1;
    }
    print(explainLines(id));
    return 0;
}

async function dispatch(invocation: Invocation, log: Log): Promise<number> {
    const { command, positionals, categoryFlags, rest, options } = invocation;
    switch (command.name) {
        case 'help': {
            const [topic] = positionals;
            if (topic === undefined) {
                print(overviewHelp());
                return 0;
            }
            const spec = findCommand(topic);
            if (spec === undefined) {
                log.bad(`There's no "${topic}" command.`);
                print(overviewHelp());
                return 1;
            }
            print(commandHelp(spec));
            return 0;
        }
        case 'status':
            return status(invocation, log);
        case 'check':
            return runScript(Scripts.start, [
                'verify',
                ...positionals,
                ...categoryFlags,
            ]);
        case 'fix':
            return runScript(Scripts.start, [
                'fix',
                ...positionals,
                ...categoryFlags,
            ]);
        case 'translate': {
            const jobs = options.get('jobs');
            if (jobs !== undefined && !(Number(jobs) >= 1)) {
                log.bad(`--jobs needs a number of at least 1, not "${jobs}".`);
                return 2;
            }
            const { translate } =
                await import('#util/verify-locales/cli/translate.ts');
            return translate(
                log,
                {
                    locales: positionals,
                    flags: categoryFlags,
                    override: options.has('override'),
                    jobs: typeof jobs === 'string' ? Number(jobs) : undefined,
                },
                { dryRun: options.has('dry-run'), yes: options.has('yes') },
            );
        }
        case 'drift':
            return runScript(Scripts.drift, rest);
        case 'add-string':
            return addString(invocation, log);
        case 'explain':
            return explain(invocation, log);
        case 'hook': {
            const { hookPreviewLines, precommit } =
                await import('#util/verify-locales/cli/hook.ts');
            if (options.has('precommit')) return precommit();
            print(hookPreviewLines());
            return 0;
        }
    }
}

async function main(): Promise<void> {
    const log: Log = new Log(false);
    const parsed = parseCommandLine(process.argv.slice(2));
    if (typeof parsed === 'string') {
        log.bad(parsed);
        process.exitCode = 2;
        return;
    }
    if (parsed !== undefined) {
        process.exitCode = await dispatch(parsed, log);
        return;
    }
    if (process.stdout.isTTY === true && process.stdin.isTTY === true) {
        const { interactive } =
            await import('#util/verify-locales/cli/interactive.ts');
        process.exitCode = await interactive(log);
        return;
    }
    // Not a terminal, so nothing can be asked: say where things stand.
    const statusCommand = parseCommandLine(['status']);
    if (typeof statusCommand === 'object')
        process.exitCode = await status(statusCommand, log);
    print(['', ...overviewHelp()]);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
