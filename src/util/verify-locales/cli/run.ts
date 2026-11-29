import { spawn } from 'node:child_process';

/** The scripts the `l10n` commands stand in front of. They stay the source of
 *  truth, and stay runnable alone: CI and translate.yml call them directly. */
export const Scripts = {
    start: 'src/util/verify-locales/start.ts',
    batch: 'src/util/verify-locales/batch.ts',
    drift: 'src/util/verify-locales/driftCLI.ts',
    l10n: 'src/util/verify-locales/cli/main.ts',
};

/** Run a verifier script with the terminal attached, resolving its exit code. */
export function runScript(
    script: string,
    args: string[],
    env: NodeJS.ProcessEnv = {},
): Promise<number> {
    return runCommand('npx', ['tsx', script, ...args], env);
}

/** Run a command with the terminal attached, resolving its exit code. */
export function runCommand(
    command: string,
    args: string[],
    env: NodeJS.ProcessEnv = {},
): Promise<number> {
    return new Promise((resolve) => {
        const child = spawn(command, args, {
            stdio: 'inherit',
            env: { ...process.env, ...env },
        });
        child.on('close', (code) => resolve(code ?? 1));
        child.on('error', () => resolve(1));
    });
}

/** Quote an argument for a shell command a contributor might copy. */
export function shellQuote(argument: string): string {
    return /^[\w@%+=:,./-]+$/.test(argument)
        ? argument
        : `'${argument.replaceAll("'", `'\\''`)}'`;
}
