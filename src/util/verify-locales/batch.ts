/**
 * Parallel-batch runner for locale translation. Spawns one `start.ts <command>
 * <locale>` child process per locale, a bounded number at a time, to parallelize
 * the otherwise-serial all-locales sweep. Each child is a fully self-scoped
 * single-locale run (start.ts only loads/writes its own locale), so there's no
 * shared state and one locale failing can't take down the others.
 *
 * The one exception is kits, which every locale appends into one shared source, so
 * they run after the parallel phase in a single child covering all of the batch's
 * locales (`planChildren`). That child processes locales in sequence, and start.ts
 * reports and continues past a locale that throws, so a failure there still costs
 * only the locale it happened in.
 *
 * Gated to translating only — `override` / `translate`, never verify/fix/ci.
 *
 * Usage:
 *   npx tsx src/util/verify-locales/batch.ts override                 # all locales, 4 at a time
 *   npx tsx src/util/verify-locales/batch.ts override --jobs 2 ja-JP ko-KR
 *   JOBS=6 npx tsx src/util/verify-locales/batch.ts translate
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { parseCategorySelection } from '#util/verify-locales/contentCategories.ts';
import Log, {
    resolveColor,
    resolveSymbols,
    stripAnsi,
    type Symbols,
} from '#util/verify-locales/Log.ts';
import {
    describeUsage,
    isTranslatorUsage,
    sumUsage,
    UsageLineMarker,
    type TranslatorUsage,
} from '#util/verify-locales/Translator.ts';
import { must } from '#util/nullable.ts';
import {
    EventsEnvironment,
    parseEventLine,
    type FindingEvent,
    type L10nEvent,
} from '#util/verify-locales/events.ts';
import { summaryLines } from '#util/verify-locales/summary.ts';

/** Commands safe to batch — only ones that translate (per-locale, independent).
 *  verify/fix/ci do cross-locale work and stay on the serial `start.ts`. */
const BATCH_COMMANDS = ['override', 'translate'] as const;
type BatchCommand = (typeof BATCH_COMMANDS)[number];

const DEFAULT_JOBS = 4;

/**
 * How a run splits into a parallel phase and a serial kit phase.
 *
 * Kits are the one content this runner cannot parallelize: every other pass writes files
 * of its own locale, while a kit is a *single* shared source every locale appends into, so
 * two children would read the same file and the later write would discard the earlier
 * one's paid work. Taken out of the parallel phase rather than serializing the whole
 * sweep, and expressed as flags so the children stay ordinary runs.
 */
export function splitKitPhase(flags: string[]): {
    parallel: string[] | undefined;
    serial: string[] | undefined;
} {
    const including = flags.some((flag) => flag.startsWith('+'));
    const kitFlags = flags.filter((flag) => flag.startsWith('+kit'));
    const others = flags.filter((flag) => !flag.startsWith('+kit'));

    // An explicit include list decides by itself whether kits are in it.
    if (including)
        return {
            parallel: others.length > 0 ? others : undefined,
            serial: kitFlags.length > 0 ? kitFlags : undefined,
        };

    // No flags, or excludes only: kits ride along, so take them out of the parallel
    // phase and give them their own.
    if (flags.includes('-kit')) return { parallel: flags, serial: undefined };
    return { parallel: [...flags, '-kit'], serial: ['+kit'] };
}

/** One child `start.ts` process: the locales it covers, the flags it carries, and
 *  the name the status board and its finished block go under. */
export type Child = { label: string; locales: string[]; flags: string[] };

/**
 * Every child a batch will spawn: the parallel ones, one locale each, and the serial
 * kit child covering **all** of the batch's locales in a single process.
 *
 * Kits must be serialized — a kit is one shared source every locale appends into — but
 * that never needed a process per locale. One child instead of N saves N-1 tsx startups
 * and N-1 loads of the locale set, which is nearly all of what the phase cost once a
 * `+kit` run stopped re-verifying everything else (see `stepsFor`).
 *
 * `locales` is the batch's own list, never every locale directory: translating a kit
 * into a locale nobody asked for costs money.
 */
export function planChildren(
    locales: string[],
    phases: ReturnType<typeof splitKitPhase>,
): { parallel: Child[]; serial: Child | undefined } {
    const parallel = phases.parallel;
    return {
        parallel:
            parallel === undefined
                ? []
                : locales.map((locale) => ({
                      label: locale,
                      locales: [locale],
                      flags: parallel,
                  })),
        serial:
            phases.serial === undefined
                ? undefined
                : { label: 'kits', locales, flags: phases.serial },
    };
}

export type BatchArgs = {
    command: BatchCommand;
    jobs: number;
    /** Explicit locales to run; empty means "all locales except en-US". */
    locales: string[];
    /** Content-category `+/-` flags to forward verbatim to each child run. */
    flags: string[];
};

function isBatchCommand(value: string | undefined): value is BatchCommand {
    return value === 'override' || value === 'translate';
}

/** Parse CLI args (everything after the script path) into a gated batch command,
 *  concurrency, and explicit locale list. Returns an error message string for bad
 *  input instead of throwing, so the caller can print usage and exit. */
export function parseBatchArgs(
    argv: string[],
    defaultJobs: number = DEFAULT_JOBS,
): BatchArgs | string {
    const command = argv[0];
    if (!isBatchCommand(command))
        return `Batch translation only supports "override" or "translate" (got "${command ?? ''}"). Use start.ts directly for verify/fix/ci.`;

    let jobs = defaultJobs;
    const locales: string[] = [];
    const flags: string[] = [];
    for (let i = 1; i < argv.length; i++) {
        // The loop bound guarantees an argument at `i`.
        const arg = must(argv[i], 'a command-line argument');
        if (arg === '--jobs' || arg.startsWith('--jobs=')) {
            const raw =
                arg === '--jobs' ? argv[++i] : arg.slice('--jobs='.length);
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 1)
                return `--jobs needs a positive integer (got "${raw ?? ''}").`;
            jobs = n;
        } else if (arg.startsWith('+') || arg.startsWith('-')) {
            // A content-category flag (locale names never start with +/-).
            flags.push(arg);
        } else {
            locales.push(arg);
        }
    }

    // Validate the category flags up front (same parser the children use), so a
    // typo fails the whole batch before any child spawns.
    const selection = parseCategorySelection(flags);
    if (typeof selection === 'string') return selection;

    return { command, jobs, locales, flags };
}

/** The locales to process: the explicit list if any, else every locale directory
 *  except en-US (the untranslated source). */
export function resolveLocales(
    explicit: string[],
    allDirs: string[],
): string[] {
    return explicit.length > 0
        ? explicit
        : allDirs.filter((dir) => dir !== 'en-US');
}

/** Run `worker` over `items` with at most `jobs` running concurrently, returning
 *  results in input order. A bounded pool: each runner pulls the next index until
 *  the list is exhausted. */
export async function runPool<T, R>(
    items: T[],
    jobs: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results: R[] = new Array<R>(items.length);
    let next = 0;
    const runner = async (): Promise<void> => {
        while (next < items.length) {
            const index = next++;
            // `index` is below `items.length`, so there is always an item.
            results[index] = await worker(
                must(items[index], 'a work item'),
                index,
            );
        }
    };
    await Promise.all(
        Array.from({ length: Math.max(1, Math.min(jobs, items.length)) }, () =>
            runner(),
        ),
    );
    return results;
}

export type LocaleResult = { locale: string; code: number; ms: number };

/** Split a child's byte stream into complete lines across chunk boundaries.
 *  `flush()` emits a trailing line that never got its newline — which the old
 *  streaming prefixer dropped silently at process close. */
export function makeLineCollector(onLine: (line: string) => void): {
    write: (data: Buffer | string) => void;
    flush: () => void;
} {
    let buffer = '';
    return {
        write(data) {
            buffer += data.toString();
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) onLine(line);
        },
        flush() {
            if (buffer.length > 0) {
                onLine(buffer);
                buffer = '';
            }
        },
    };
}

/** Cut `text` to `width` visible columns, measuring with ANSI stripped so a
 *  colored line isn't truncated by its escape sequences. Closes any severed
 *  sequence with a reset so color can't bleed into the rest of the board. */
export function truncate(text: string, width: number): string {
    if (width <= 0) return '';
    if (stripAnsi(text).length <= width) return text;
    let visible = 0;
    let out = '';
    for (let i = 0; i < text.length;) {
        const escape = /^\u001B\[[0-9;]*m/.exec(text.slice(i));
        if (escape !== null) {
            out += escape[0];
            i += escape[0].length;
            continue;
        }
        if (visible >= width - 1) break;
        out += text[i];
        visible++;
        i++;
    }
    return out + '…\u001B[0m';
}

const seconds = (ms: number) => `${Math.round(ms / 1000)}s`;

/** One finished locale as a contiguous block: a titled rule, its whole output
 *  indented beneath, and a verdict. Contiguity is the point — it replaces the
 *  per-line `[locale]` prefix that made four concurrent runs unreadable. */
export function formatBlock(
    result: LocaleResult,
    lines: string[],
    symbols: Symbols,
    width = 60,
): string[] {
    const unicode = symbols.good === '✓';
    const rule = unicode ? '─' : '-';
    const title = `${rule}${rule} ${result.locale} `;
    const verdict =
        result.code === 0
            ? `${symbols.good} ${result.locale} finished in ${seconds(result.ms)}`
            : `${symbols.bad} ${result.locale} failed (exit ${result.code}) after ${seconds(result.ms)}`;
    return [
        title + rule.repeat(Math.max(0, width - stripAnsi(title).length)),
        ...lines.map((line) => '  ' + line),
        verdict,
        '',
    ];
}

export type LocaleState = {
    locale: string;
    /** The child's most recent output line, shown when it reports no events. */
    latest: string;
    /** The unit of work under way, from the child's events. */
    phase?: string;
    done?: number | undefined;
    total?: number | undefined;
    /** What this locale has spent so far, in dollars. */
    dollars?: number;
};

/** A fixed-width bar, ASCII where the board's symbols are. */
export function progressBar(
    done: number,
    total: number,
    width: number,
    unicode: boolean,
): string {
    const filled =
        total <= 0 ? 0 : Math.round((Math.min(done, total) / total) * width);
    return unicode
        ? '█'.repeat(filled) + '░'.repeat(width - filled)
        : '[' + '#'.repeat(filled) + '.'.repeat(width - filled) + ']';
}

/** One running locale's line: its progress when it reported any, its last
 *  line of output otherwise. */
function stateLine(state: LocaleState, unicode: boolean): string {
    const cost =
        state.dollars === undefined || state.dollars === 0
            ? ''
            : `  $${state.dollars.toFixed(2)}`;
    if (state.phase === undefined) return state.latest + cost;
    const count =
        state.done !== undefined && state.total !== undefined
            ? `${progressBar(state.done, state.total, 12, unicode)} ${state.done}/${state.total}  `
            : '';
    return `${count}${state.phase}${cost}`;
}

/** The live board: one line per running locale showing its most recent output,
 *  plus a progress counter. Pure, so truncation and the counter are testable. */
export function boardLines(
    running: LocaleState[],
    done: number,
    queued: number,
    elapsedMs: number,
    columns: number,
    /** Spent so far across the whole batch, finished locales included. */
    dollars = 0,
    unicode = true,
): string[] {
    const width = Math.max(20, columns - 1);
    const pad = Math.max(0, ...running.map((r) => r.locale.length));
    return [
        ...running.map((r) =>
            truncate(
                `${r.locale.padEnd(pad)}  ${stateLine(r, unicode)}`,
                width,
            ),
        ),
        truncate(
            `${done} done · ${running.length} running · ${queued} queued · ${seconds(elapsedMs)}${dollars > 0 ? ` · ≈$${dollars.toFixed(2)} so far` : ''}`,
            width,
        ),
    ];
}

/**
 * Repaints the board in place above the scrollback. Only constructed for a
 * TTY: GitHub Actions renders SGR color but shows cursor-movement codes as
 * literal garbage, so CI gets the plain stream instead.
 */
class StatusBoard {
    private drawn = 0;
    private readonly timer: NodeJS.Timeout;
    private readonly startedAt: number;
    readonly running = new Map<string, LocaleState>();
    done = 0;
    queued = 0;
    /** The latest spend each locale reported, kept after it finishes. */
    readonly spent = new Map<string, number>();
    unicode = true;

    constructor(startedAt: number, queued: number) {
        this.startedAt = startedAt;
        this.queued = queued;
        process.stdout.write('\u001B[?25l');
        // The collectors only update state; this paints. Repainting per child
        // chunk flickers and burns CPU on a chatty translate run.
        this.timer = setInterval(() => this.render(), 100);
        this.timer.unref();
    }

    private render(): void {
        const lines = boardLines(
            [...this.running.values()],
            this.done,
            this.queued,
            Date.now() - this.startedAt,
            // `||`, not `??`: a pty that reports 0 columns is as useless as one
            // that reports none, and would truncate every line to the minimum.
            process.stdout.columns || 80,
            [...this.spent.values()].reduce((sum, n) => sum + n, 0),
            this.unicode,
        );
        // Move up over the previous frame, then clear and rewrite each line.
        // Never a full-screen clear, so finished blocks stay in scrollback.
        let out = this.drawn > 0 ? `\u001B[${this.drawn}A` : '';
        for (const line of lines) out += `\u001B[2K${line}\n`;
        process.stdout.write(out);
        this.drawn = lines.length;
    }

    /** Erase the board so a finished block can be written where it was. Paired
     *  with `resume()` by `write()`, which is the only caller. */
    private erase(): void {
        if (this.drawn > 0)
            process.stdout.write(`\u001B[${this.drawn}A\u001B[0J`);
        this.drawn = 0;
    }

    /** Erase, print, repaint — synchronously, in one call. `process.stdout` to
     *  a TTY is synchronous and Node is single-threaded, so the repaint timer
     *  can't interleave and tear the frame. */
    write(lines: string[]): void {
        this.erase();
        process.stdout.write(lines.join('\n') + '\n');
        this.render();
    }

    stop(): void {
        clearInterval(this.timer);
        this.erase();
        process.stdout.write('\u001B[?25h');
    }
}

/** Run one child `start.ts` process over `child.locales`, buffering its output so
 *  the whole run prints as one contiguous block, and resolving with its exit code
 *  (never rejecting, so one failure doesn't abort the pool). Inherits env
 *  (WORDPLAY_TRANSLATOR, ANTHROPIC_API_KEY). */
function runChild(
    command: BatchCommand,
    child: Child,
    env: NodeJS.ProcessEnv,
    symbols: Symbols,
    board: StatusBoard | undefined,
    emit: (lines: string[]) => void,
    /** Receives the child's translator usage (its `[translator-usage]` line)
     *  so the batch can sum tokens and cost across locales. */
    onUsage?: (usage: TranslatorUsage[]) => void,
    /** Receives the child's structured events, with its row on the board. */
    onEvent?: (event: L10nEvent, state: LocaleState) => void,
): Promise<LocaleResult> {
    const { label: locale, flags } = child;
    return new Promise((resolve) => {
        const startedAt = Date.now();
        const buffered: string[] = [];
        const state: LocaleState = { locale, latest: 'starting…' };
        board?.running.set(locale, state);
        if (board === undefined) emit([`${symbols.pending} ${locale} started`]);

        const collector = makeLineCollector((line) => {
            // Events feed the board and the summary, never the block.
            const event = parseEventLine(line);
            if (event !== undefined) {
                onEvent?.(event, state);
                return;
            }
            // The machine-readable usage line is for this parent, not the
            // human block — capture it and keep it out of the display. The
            // child's human-readable usage summary still shows.
            if (line.startsWith(UsageLineMarker)) {
                try {
                    const parsed: unknown = JSON.parse(
                        line.slice(UsageLineMarker.length),
                    );
                    if (Array.isArray(parsed))
                        onUsage?.(parsed.filter(isTranslatorUsage));
                } catch {
                    // A torn line loses one locale's numbers, not the batch.
                }
                return;
            }
            buffered.push(line);
            if (line.trim().length > 0) state.latest = line.trim();
        });
        const done = (code: number) => {
            collector.flush();
            board?.running.delete(locale);
            if (board !== undefined) board.done++;
            const result = { locale, code, ms: Date.now() - startedAt };
            emit(formatBlock(result, buffered, symbols));
            resolve(result);
        };

        const process_ = spawn(
            'npx',
            [
                'tsx',
                'src/util/verify-locales/start.ts',
                command,
                ...child.locales,
                ...flags,
            ],
            // The board owns the terminal, so a child must never be able to
            // block reading stdin.
            { env, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        process_.stdout.on('data', collector.write);
        process_.stderr.on('data', collector.write);
        process_.on('close', (code) => done(code ?? 1));
        process_.on('error', (error) => {
            buffered.push(`failed to start: ${error}`);
            done(1);
        });
    });
}

async function main(): Promise<void> {
    // Annotated so TypeScript narrows past `log.exit()`, which returns `never`
    // — control-flow analysis only does that for an explicitly typed receiver.
    const log: Log = new Log(false);
    const symbols = resolveSymbols();
    const parsed = parseBatchArgs(
        process.argv.slice(2),
        Number(process.env.JOBS) || DEFAULT_JOBS,
    );
    if (typeof parsed === 'string') log.exit(parsed);

    const allDirs = fs
        .readdirSync(path.join('static', 'locales'), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    const locales = resolveLocales(parsed.locales, allDirs);
    if (locales.length === 0) log.exit('No locales to process.');

    // A child's stdout is a pipe, never a TTY, so it can't decide for itself —
    // push the parent's decision down so both agree and the buffered lines we
    // reprint carry the same palette as everything else.
    const color = resolveColor();
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        ...(color ? { FORCE_COLOR: '1' } : { NO_COLOR: '1' }),
        // Progress, cost and findings come back as events; see events.ts.
        [EventsEnvironment]: '1',
    };

    log.say(
        `Batch ${parsed.command}: ${locales.length} locale(s), ${parsed.jobs} at a time${parsed.flags.length > 0 ? ` [${parsed.flags.join(' ')}]` : ''} → ${locales.join(', ')}`,
    );

    const startedAt = Date.now();
    const phases = splitKitPhase(parsed.flags);
    const plan = planChildren(locales, phases);
    const childCount =
        plan.parallel.length + (plan.serial === undefined ? 0 : 1);
    const board =
        process.stdout.isTTY === true
            ? new StatusBoard(startedAt, childCount)
            : undefined;
    // The board owns the terminal when it exists, so every write goes through
    // it; otherwise straight to stdout.
    const emit = (lines: string[]) =>
        board !== undefined
            ? board.write(lines)
            : process.stdout.write(lines.join('\n') + '\n');

    // An interrupted run must not leave the cursor hidden in the user's shell.
    const restore = () => board?.stop();
    process.on('exit', restore);
    process.on('SIGINT', () => {
        restore();
        process.exit(130);
    });

    // Usage reported by each child, summed at the end so a batch reports one
    // total token/cost figure rather than 29 scattered ones.
    const usage: TranslatorUsage[] = [];
    const findings: FindingEvent[] = [];
    if (board !== undefined) board.unicode = symbols.good === '✓';
    const onEvent = (event: L10nEvent, state: LocaleState) => {
        switch (event.type) {
            case 'phase':
                state.phase = event.phase;
                state.done = undefined;
                state.total = event.total;
                break;
            case 'progress':
                state.done = event.done;
                state.total = event.total;
                break;
            case 'cost':
                state.dollars = event.dollars;
                // Keyed by row, which is one locale or the kit phase.
                board?.spent.set(state.locale, event.dollars);
                break;
            case 'finding':
                findings.push(event);
                break;
            case 'locale':
                // The kit child covers several locales in turn.
                state.phase = `${event.locale}…`;
                break;
        }
    };
    const run = (child: Child) => {
        if (board !== undefined) board.queued--;
        return runChild(
            parsed.command,
            child,
            env,
            symbols,
            board,
            emit,
            (childUsage) => usage.push(...childUsage),
            onEvent,
        );
    };

    const results = await runPool(plan.parallel, parsed.jobs, run);
    // One child, alone, and only after the parallel phase: see `splitKitPhase` for why
    // kit writes are serialized, and `planChildren` for why that is one process rather
    // than one per locale. Every result is a distinct child, so the summary below counts
    // each once — it used to push N locales twice and report `2N ok`.
    if (plan.serial !== undefined) results.push(await run(plan.serial));
    board?.stop();

    const failed = results.filter((r) => r.code !== 0);
    const summary = log.scope('Batch summary');
    for (const r of results)
        if (r.code === 0) summary.good(`${r.locale} (${seconds(r.ms)})`);
        else summary.bad(`${r.locale} (${seconds(r.ms)})`);
    if (usage.length > 0) {
        const usageLog = log.scope('API usage');
        const combined = sumUsage(usage);
        for (const entry of combined) usageLog.say(describeUsage(entry));
        const known = combined.filter((entry) => entry.cost !== undefined);
        if (known.length > 0)
            usageLog.say(
                `Estimated cost: $${known.reduce((sum, entry) => sum + (entry.cost ?? 0), 0).toFixed(2)}`,
            );
    }
    for (const line of summaryLines(findings, {
        locales: locales.length,
        fixing: true,
        width: process.stdout.columns || 100,
    }))
        log.print(line.kind, line.text, line.depth);
    log.say(
        `Done in ${seconds(Date.now() - startedAt)} — ${results.length - failed.length} ok, ${failed.length} failed.`,
    );
    process.exitCode = failed.length > 0 ? 1 : 0;
}

// Only run when invoked directly, so importing the helpers (e.g. in tests) never
// spawns processes.
if (process.argv[1]?.endsWith('batch.ts'))
    main().catch((error) => {
        console.error(error);
        process.exit(1);
    });
