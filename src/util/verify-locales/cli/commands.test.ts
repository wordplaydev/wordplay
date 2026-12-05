import { describe, expect, test } from 'vitest';
import {
    Commands,
    commandHelp,
    parseCommandLine,
    suggest,
} from '#util/verify-locales/cli/commands.ts';

function parse(line: string) {
    const parsed = parseCommandLine(line.split(' ').filter((t) => t !== ''));
    if (typeof parsed !== 'object')
        throw new Error(`Expected an invocation, got ${parsed}`);
    return parsed;
}

describe('parseCommandLine', () => {
    test('nothing is undefined, so the caller can go interactive', () => {
        expect(parseCommandLine([])).toBeUndefined();
    });

    test('separates locales, category flags and options', () => {
        const invocation = parse(
            'translate ja-JP es-MX +locale:ui.edit --jobs 2 --dry-run',
        );
        expect(invocation.command.name).toBe('translate');
        expect(invocation.positionals).toEqual(['ja-JP', 'es-MX']);
        expect(invocation.categoryFlags).toEqual(['+locale:ui.edit']);
        expect(invocation.options.get('jobs')).toBe('2');
        expect(invocation.options.get('dry-run')).toBe(true);
    });

    test('takes --flag=value', () => {
        expect(parse('translate --jobs=6').options.get('jobs')).toBe('6');
    });

    // The old scripts ignored a flag they didn't know, which is how a typo
    // became a full, paid run.
    test('refuses an unknown flag and suggests the one meant', () => {
        expect(parseCommandLine(['translate', '--dryrun'])).toMatch(
            /Did you mean --dry-run\?/,
        );
    });

    test('suggests a command for a typo', () => {
        expect(parseCommandLine(['trnaslate'])).toMatch(/"translate"/);
    });

    test('refuses a flag missing its value', () => {
        expect(parseCommandLine(['translate', '--jobs'])).toMatch(
            /--jobs needs/,
        );
    });

    test('validates category flags with the verifier own parser', () => {
        expect(parseCommandLine(['check', '+locale', '-howto'])).toMatch(
            /Cannot mix/,
        );
        expect(parseCommandLine(['status', '+locale'])).toMatch(
            /takes no category flags/,
        );
    });

    test('passes a passthrough command its arguments verbatim', () => {
        const invocation = parse('drift ja-JP --since main --unknown');
        expect(invocation.rest).toEqual([
            'ja-JP',
            '--since',
            'main',
            '--unknown',
        ]);
    });

    test('--help on any command is help for that command', () => {
        const invocation = parse('fix --help');
        expect(invocation.command.name).toBe('help');
        expect(invocation.positionals).toEqual(['fix']);
    });
});

test('suggest declines when nothing is close', () => {
    expect(suggest('zzzzzz', ['status', 'check'])).toBeUndefined();
});

test('every command documents itself', () => {
    for (const command of Commands) {
        expect(command.summary.length).toBeGreaterThan(0);
        expect(commandHelp(command).join('\n')).toContain(command.name);
    }
});
