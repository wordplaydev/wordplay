/**
 * The `l10n` command line, described once. Parsing, `l10n help`, the
 * interactive menu and LOCALIZATION.md are all read from this table, so a flag
 * that exists is documented and a flag that is documented exists.
 */

import {
    CATEGORY_DESCRIPTIONS,
    CONTENT_CATEGORIES,
    parseCategorySelection,
} from '#util/verify-locales/contentCategories.ts';
import { must } from '#util/nullable.ts';

export type FlagSpec = {
    /** Without the leading `--`. */
    name: string;
    /** The value's placeholder, for a flag that takes one (`--jobs 4`). */
    value?: string;
    summary: string;
};

export type CommandName =
    | 'status'
    | 'check'
    | 'fix'
    | 'translate'
    | 'drift'
    | 'add-string'
    | 'explain'
    | 'hook'
    | 'help';

export type CommandSpec = {
    name: CommandName;
    /** One line, shown in the command list. */
    summary: string;
    /** What follows the command name in a usage line. */
    usage: string;
    /** A paragraph or two of explanation for `help <command>`. */
    description: string[];
    flags: FlagSpec[];
    /** Whether positionals are locale codes. */
    locales: boolean;
    /** Whether `+category`/`-category` flags are accepted. */
    categories: boolean;
    /** Whether unknown `--` flags are passed through rather than refused. */
    passthrough?: boolean;
    /** The npm script it stands in for, if any, so the old name is findable. */
    replaces?: string[];
    examples: { command: string; does: string }[];
};

export const Commands: CommandSpec[] = [
    {
        name: 'status',
        summary:
            'Show what this branch changed and what each locale still needs',
        usage: '[locales…] [--artifacts] [--json]',
        description: [
            "Counts each locale's unwritten ($?), revised ($!) and machine-translated ($~) strings, lists the en-US strings this branch reworded, says when a locale's assembled file is behind its sections, and says what the pre-commit hook will do with what is staged. It reads files and git only, so it is free and takes a few seconds. With --artifacts it also checks the generated locale files, which takes longer.",
        ],
        flags: [
            {
                name: 'artifacts',
                summary:
                    'Also rebuild the generated locale files in memory to see if they are stale (about 25s)',
            },
            { name: 'json', summary: 'Print the status as JSON, for scripts' },
        ],
        locales: true,
        categories: false,
        examples: [
            { command: 'npm run l10n -- status', does: 'every locale' },
            {
                command: 'npm run l10n -- status ja-JP --json',
                does: 'one locale, as JSON',
            },
        ],
    },
    {
        name: 'check',
        summary: 'Verify locales and report problems, changing nothing',
        usage: '[locales…] [+category|-category…]',
        description: [
            'Runs every locale check and ends with a summary grouped by check, each saying how it is fixed. Changes no files. With no locales it also runs the checks that span every locale.',
        ],
        flags: [],
        locales: true,
        categories: true,
        replaces: ['npm run locales'],
        examples: [
            { command: 'npm run l10n -- check', does: 'every locale' },
            {
                command: 'npm run l10n -- check fr-FR +howto',
                does: "only fr-FR's how-tos",
            },
        ],
    },
    {
        name: 'fix',
        summary: 'Repair everything that can be repaired without translating',
        usage: '[locales…] [+category|-category…]',
        description: [
            'Runs the checks and applies every free repair: padding missing strings with $?-marked English, regenerating artifacts, restoring links, queueing drifted strings with $!. Never calls a translator, so it costs nothing.',
        ],
        flags: [],
        locales: true,
        categories: true,
        replaces: ['npm run locales-fix'],
        examples: [
            { command: 'npm run l10n -- fix', does: 'every locale' },
            { command: 'npm run l10n -- fix de-DE', does: 'one locale' },
        ],
    },
    {
        name: 'translate',
        summary: 'Machine translate what is unwritten or revised (paid)',
        usage: '[locales…] [+category|-category…] [--jobs N] [--override] [--dry-run] [--yes]',
        description: [
            "Translates every $? (unwritten) and $! (revised) string in the chosen locales and content, several locales at a time, showing each locale's progress and the running cost. It first shows an estimate and the equivalent command, and asks before spending anything.",
            'A +category flag narrows the run to that content, and +category:<specifier> to one item of it; a -category flag skips translating that content while still checking it.',
        ],
        flags: [
            {
                name: 'jobs',
                value: 'N',
                summary: 'How many locales to translate at once (default 4)',
            },
            {
                name: 'override',
                summary:
                    'Also re-translate machine-translated ($~) strings, replacing them',
            },
            {
                name: 'dry-run',
                summary: 'Show the estimate and command, and translate nothing',
            },
            { name: 'yes', summary: "Don't ask before spending" },
        ],
        locales: true,
        categories: true,
        replaces: [
            'npm run locales-translate',
            'npm run locales-translate-parallel',
            'npm run locales-override-parallel',
        ],
        examples: [
            {
                command: 'npm run l10n -- translate ja-JP --dry-run',
                does: 'what translating ja-JP would cost',
            },
            {
                command: 'npm run l10n -- translate es-MX +locale:ui.edit',
                does: "only es-MX's strings under ui.edit",
            },
            {
                command: 'npm run l10n -- translate +howto:choose-adventure',
                does: 'one how-to, in every locale',
            },
        ],
    },
    {
        name: 'drift',
        summary: 'Find translations whose English changed after they did',
        usage: '[locales…] [--since <ref>] [--mark] [--details] …',
        description: [
            'A translation is stale when its en-US source last changed after it did, which git records exactly. With no flags this is a census of every locale (about 40s); --since asks only about drift introduced since a commit, which is what CI gates on.',
        ],
        flags: [
            {
                name: 'since',
                value: 'ref',
                summary: 'Only drift introduced since this commit',
            },
            { name: 'mark', summary: 'Queue stale translations with $!' },
            { name: 'details', summary: 'Print every stale string' },
            {
                name: 'only-machine',
                summary: 'Only machine-translated strings',
            },
            {
                name: 'json',
                value: 'file',
                summary: 'Write the census to a file',
            },
            { name: 'links', summary: 'Find lost @Concept links instead' },
            {
                name: 'staged',
                summary: 'Only en-US strings changed in what is staged',
            },
            {
                name: 'fail-on-drift',
                summary: 'Exit with an error when anything is stale',
            },
        ],
        locales: true,
        categories: false,
        passthrough: true,
        replaces: ['npm run locales-drift'],
        examples: [
            {
                command: 'npm run l10n -- drift --since main',
                does: 'what this branch left behind',
            },
        ],
    },
    {
        name: 'add-string',
        summary:
            'Run the steps that follow adding an interface string, in order',
        usage: '[--yes]',
        description: [
            'After declaring a string in src/locale/*.ts and writing its en-US value, four more steps must run in this order: create-schemas, locales-assemble, locales-fix, and (paid) translation. Skipping the middle two fails silently: locales-fix reports success and pads nothing, and the app then crashes in every other language. This runs each step, checks it worked, and stops at the first failure.',
        ],
        flags: [
            { name: 'yes', summary: 'Translate at the end without asking' },
        ],
        locales: false,
        categories: false,
        examples: [
            { command: 'npm run l10n -- add-string', does: 'all steps' },
        ],
    },
    {
        name: 'explain',
        summary: 'Say what a check means and how to fix what it found',
        usage: '[check]',
        description: [
            "Every problem a check reports carries the check's name. This explains why the check exists and how its findings are fixed. With no check, it lists them all.",
        ],
        flags: [],
        locales: false,
        categories: false,
        examples: [
            {
                command: 'npm run l10n -- explain link-target',
                does: 'one check',
            },
        ],
    },
    {
        name: 'hook',
        summary: 'Show what the pre-commit hook will do with what is staged',
        usage: '[--precommit]',
        description: [
            'The pre-commit hook formats staged files and, when localization files are staged, checks the generated files and localized examples they feed. This shows what it would run for what is staged now, and why, without running anything.',
            'Skip the localization checks for one commit with WORDPLAY_SKIP_SWEEP=1 git commit, or skip the whole hook with git commit --no-verify.',
        ],
        flags: [
            {
                name: 'precommit',
                summary: 'Run the checks (what the hook itself calls)',
            },
        ],
        locales: false,
        categories: false,
        examples: [{ command: 'npm run l10n -- hook', does: 'preview' }],
    },
    {
        name: 'help',
        summary: 'Explain a command',
        usage: '[command]',
        description: [],
        flags: [],
        locales: false,
        categories: false,
        examples: [{ command: 'npm run l10n -- help translate', does: '' }],
    },
];

export function findCommand(name: string): CommandSpec | undefined {
    return Commands.find((command) => command.name === name);
}

export type Invocation = {
    command: CommandSpec;
    /** Locales, or a command's other arguments (`explain <check>`). */
    positionals: string[];
    /** The raw `+`/`-` category tokens, validated. */
    categoryFlags: string[];
    /** `--flag` → its value, or true for a flag that takes none. */
    options: Map<string, string | true>;
    /** Tokens forwarded untouched by a passthrough command. */
    rest: string[];
};

/** Edit distance, for suggesting the flag or command someone meant. */
function distance(a: string, b: string): number {
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        for (let j = 1; j <= b.length; j++)
            current.push(
                Math.min(
                    (previous[j] ?? 0) + 1,
                    (current[j - 1] ?? 0) + 1,
                    (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
                ),
            );
        previous = current;
    }
    return previous[b.length] ?? 0;
}

/** The closest of `options` to `word`, if any is close enough to be a typo. */
export function suggest(word: string, options: string[]): string | undefined {
    const ranked = options
        .map((option) => ({ option, cost: distance(word, option) }))
        .sort((a, b) => a.cost - b.cost);
    const best = ranked[0];
    return best !== undefined && best.cost <= Math.max(2, word.length / 3)
        ? best.option
        : undefined;
}

const isCategoryToken = (token: string) => /^[+-][a-z]/.test(token);

/**
 * Parse an `l10n` command line (everything after `l10n`) into an invocation, or
 * a usage error. An empty command line is `undefined`: the caller decides
 * between the interactive menu and the status.
 */
export function parseCommandLine(
    args: string[],
): Invocation | string | undefined {
    const [first, ...tail] = args;
    if (first === undefined) return undefined;
    if (first === '--help' || first === '-h')
        return parseCommandLine(['help', ...tail]);
    const command = findCommand(first);
    if (command === undefined) {
        const guess = suggest(
            first,
            Commands.map((command) => command.name),
        );
        return `"${first}" isn't an l10n command.${guess === undefined ? '' : ` Did you mean "${guess}"?`} Run "npm run l10n -- help" to see them all.`;
    }

    const invocation: Invocation = {
        command,
        positionals: [],
        categoryFlags: [],
        options: new Map(),
        rest: [],
    };
    for (let index = 0; index < tail.length; index++) {
        const token = tail[index] ?? '';
        if (token === '--help' || token === '-h') {
            return {
                ...invocation,
                command: must(findCommand('help'), 'the help command'),
                positionals: [command.name],
            };
        }
        if (token.startsWith('--')) {
            const [name = '', inline] = token.slice(2).split(/=(.*)/s, 2);
            const flag = command.flags.find((flag) => flag.name === name);
            if (flag === undefined) {
                if (command.passthrough) {
                    invocation.rest.push(token);
                    continue;
                }
                const guess = suggest(
                    name,
                    command.flags.map((flag) => flag.name),
                );
                return `"${command.name}" has no --${name} flag.${guess === undefined ? '' : ` Did you mean --${guess}?`} Run "npm run l10n -- help ${command.name}".`;
            }
            if (command.passthrough) invocation.rest.push(token);
            if (flag.value === undefined) {
                invocation.options.set(name, true);
                continue;
            }
            const value = inline ?? tail[++index];
            if (value === undefined || value.startsWith('--'))
                return `--${name} needs a ${flag.value}.`;
            if (command.passthrough && inline === undefined)
                invocation.rest.push(value);
            invocation.options.set(name, value);
            continue;
        }
        if (isCategoryToken(token)) {
            if (!command.categories)
                return `"${command.name}" takes no category flags like "${token}".`;
            invocation.categoryFlags.push(token);
            continue;
        }
        invocation.positionals.push(token);
        if (command.passthrough) invocation.rest.push(token);
    }

    if (invocation.categoryFlags.length > 0) {
        const selection = parseCategorySelection(invocation.categoryFlags);
        if (typeof selection === 'string') return selection;
    }
    return invocation;
}

/** The usage line for a command, as typed through npm. */
export function usageLine(command: CommandSpec): string {
    return `npm run l10n -- ${command.name} ${command.usage}`.trimEnd();
}

/** `l10n help`: every command, one line each. */
export function overviewHelp(): string[] {
    const width = Math.max(...Commands.map((command) => command.name.length));
    return [
        'Localization tools for Wordplay.',
        '',
        'Usage: npm run l10n                 (interactive, in a terminal)',
        '       npm run l10n -- <command> …',
        '',
        'Commands:',
        ...Commands.map(
            (command) => `  ${command.name.padEnd(width)}  ${command.summary}`,
        ),
        '',
        'Run "npm run l10n -- help <command>" for one command\'s flags and examples.',
    ];
}

/** The category flags, explained, for any command that takes them. */
export function categoryHelp(): string[] {
    const width = Math.max(...CONTENT_CATEGORIES.map((name) => name.length));
    return [
        'Content (category flags):',
        '  +<category>             only this content (repeatable)',
        '  +<category>:<specifier> only one item of it',
        "  -<category>             everything but this; it's still checked, just not translated",
        ...CONTENT_CATEGORIES.map((category) => {
            const { summary, specifier } = CATEGORY_DESCRIPTIONS[category];
            return `  ${category.padEnd(width)}  ${summary}${specifier === undefined ? '' : ` — specifier: ${specifier}`}`;
        }),
    ];
}

/** `l10n help <command>`. */
export function commandHelp(command: CommandSpec): string[] {
    const flagWidth = Math.max(
        0,
        ...command.flags.map(
            (flag) =>
                flag.name.length +
                (flag.value === undefined ? 0 : flag.value.length + 3),
        ),
    );
    return [
        `Usage: ${usageLine(command)}`,
        '',
        command.summary + '.',
        ...command.description.flatMap((paragraph) => ['', paragraph]),
        ...(command.locales
            ? ['', 'Locales are codes like ja-JP. With none, every locale.']
            : []),
        ...(command.flags.length > 0
            ? [
                  '',
                  'Flags:',
                  ...command.flags.map(
                      (flag) =>
                          `  --${`${flag.name}${flag.value === undefined ? '' : ` <${flag.value}>`}`.padEnd(flagWidth)}  ${flag.summary}`,
                  ),
              ]
            : []),
        ...(command.categories ? ['', ...categoryHelp()] : []),
        ...(command.replaces === undefined
            ? []
            : [
                  '',
                  `Replaces: ${command.replaces.join(', ')} (which still work).`,
              ]),
        ...(command.examples.length > 0 && command.name !== 'help'
            ? [
                  '',
                  'Examples:',
                  ...command.examples.map(
                      (example) =>
                          `  ${example.command}${example.does === '' ? '' : `   # ${example.does}`}`,
                  ),
              ]
            : []),
    ];
}
