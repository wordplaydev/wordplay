/**
 * `npm run l10n`: one front door to the localization tools. With no command in
 * a terminal it is interactive; otherwise each command is documented in
 * commands.ts and runs the script it stands in front of.
 */
import '#util/verify-locales/loadEnv.ts';
import Log from '#util/verify-locales/Log.ts';
import {
    commandHelp,
    findCommand,
    overviewHelp,
    parseCommandLine,
    type Invocation,
} from '#util/verify-locales/cli/commands.ts';
import { runScript, Scripts } from '#util/verify-locales/cli/run.ts';
import { getStatus } from '#util/verify-locales/cli/status.ts';
import {
    artifactLines,
    statusLines,
} from '#util/verify-locales/cli/statusView.ts';
import { checkArtifacts } from '#util/verify-locales/cli/artifacts.ts';
import { getTranslatedLocales } from '#util/verify-locales/drift.ts';
import { translate } from '#util/verify-locales/cli/translate.ts';

const print = (lines: string[]) =>
    process.stdout.write(lines.join('\n') + '\n');

async function dispatch(invocation: Invocation, log: Log): Promise<number> {
    const { command, positionals, categoryFlags, rest } = invocation;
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
        case 'status': {
            const status = getStatus(positionals);
            if (typeof status === 'string') {
                log.bad(status);
                return 1;
            }
            const artifacts = invocation.options.has('artifacts')
                ? await checkArtifacts(['en-US', ...getTranslatedLocales()])
                : undefined;
            if (invocation.options.has('json'))
                process.stdout.write(
                    JSON.stringify({ ...status, artifacts }, null, 2) + '\n',
                );
            else print([...statusLines(status), ...artifactLines(artifacts)]);
            return 0;
        }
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
            const jobs = invocation.options.get('jobs');
            if (jobs !== undefined && !(Number(jobs) >= 1)) {
                log.bad(`--jobs needs a number of at least 1, not "${jobs}".`);
                return 2;
            }
            return translate(
                log,
                {
                    locales: positionals,
                    flags: categoryFlags,
                    override: invocation.options.has('override'),
                    jobs: typeof jobs === 'string' ? Number(jobs) : undefined,
                },
                {
                    dryRun: invocation.options.has('dry-run'),
                    yes: invocation.options.has('yes'),
                },
            );
        }
        case 'drift':
            return runScript(Scripts.drift, rest);
        default:
            log.bad(`"${command.name}" isn't built yet.`);
            return 1;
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
    if (parsed === undefined) {
        print(overviewHelp());
        return;
    }
    process.exitCode = await dispatch(parsed, log);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
