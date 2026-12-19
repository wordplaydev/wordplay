import { Chalk } from 'chalk';
import { Checks, type CheckId } from '#util/verify-locales/checks.ts';
import {
    eventLine,
    eventsRequested,
    type FindingEvent,
    type L10nEvent,
} from '#util/verify-locales/events.ts';

/** The kinds of line the locale tooling emits. One table below decides each
 *  kind's symbol and color, so every script in the family reads the same. */
export type LogKind =
    'header' | 'note' | 'pending' | 'good' | 'warning' | 'bad';

export type Symbols = Record<LogKind, string>;

const UnicodeSymbols: Symbols = {
    header: '▸',
    note: '·',
    pending: '…',
    good: '✓',
    warning: '!',
    bad: '✗',
};

/** Legacy Windows consoles (conhost — anything that isn't Windows Terminal)
 *  render the glyphs above as boxes, so fall back to ASCII there. */
const AsciiSymbols: Symbols = {
    header: '>',
    note: '-',
    pending: '..',
    good: 'v',
    warning: '!',
    bad: 'x',
};

/** Chalk emits only SGR sequences, so this narrow pattern is enough to measure
 *  a colored line's visible width (batch.ts's status board needs that). */
const AnsiPattern = /\u001B\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
    return text.replace(AnsiPattern, '');
}

/**
 * Whether to emit ANSI color. Honors NO_COLOR and FORCE_COLOR (no-color.org),
 * then falls back to "a terminal, or a CI that renders ANSI anyway" — GitHub
 * Actions isn't a TTY but does render SGR, and colored errors matter most
 * there. Exported so the rule is testable without a real terminal.
 */
export function resolveColor(
    env: NodeJS.ProcessEnv = process.env,
    isTTY: boolean = process.stdout.isTTY === true,
): boolean {
    if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
    if (env.FORCE_COLOR !== undefined)
        return !['0', 'false', ''].includes(env.FORCE_COLOR);
    return isTTY || env.CI !== undefined;
}

export function resolveSymbols(
    platform: string = process.platform,
    env: NodeJS.ProcessEnv = process.env,
): Symbols {
    return platform === 'win32' && env.WT_SESSION === undefined
        ? AsciiSymbols
        : UnicodeSymbols;
}

export type LogOptions = {
    /** Where finished lines go. Defaults to stdout — never stderr, so a child's
     *  lines can't reorder against each other in batch.ts's pipe. */
    sink?: (line: string) => void;
    color?: boolean;
    symbols?: Symbols;
    /** How the process ends on a fatal or fail-fast. Injected so tests can
     *  assert the exit code without killing the test runner. */
    exit?: (code: number) => never;
    /** Where structured events go. Defaults to `[l10n-event]` lines on the
     *  sink when a parent process asked for them, and nowhere otherwise. */
    events?: ((event: L10nEvent) => void) | false;
    /** Whether a problem only a paid translation run fixes is a warning rather
     *  than an error. Defaults to `WORDPLAY_TRANSLATION=deferred`, which CI sets
     *  for pull requests into `dev`: translation is bought once per release. */
    deferTranslation?: boolean;
};

/** Whether the environment asks for translation to be deferred to release. */
export function translationDeferred(
    env: NodeJS.ProcessEnv = process.env,
): boolean {
    return env.WORDPLAY_TRANSLATION === 'deferred';
}

/** The state one run shares across every logger in it, so an error reported at
 *  any depth still counts toward the root's `errorCount`. */
class Run {
    readonly failOnBad: boolean;
    readonly sink: (line: string) => void;
    readonly symbols: Symbols;
    readonly paint: Record<LogKind, (text: string) => string>;
    readonly exit: (code: number) => never;
    readonly events: ((event: L10nEvent) => void) | undefined;
    readonly deferTranslation: boolean;
    badCount = 0;
    /** Every tagged or untagged problem reported, for the end-of-run summary. */
    readonly findings: FindingEvent[] = [];
    /** The locale being worked on, which every finding and event carries. */
    locale: string | undefined = undefined;

    constructor(failOnBad: boolean, options: LogOptions) {
        // A local Chalk instance rather than mutating the global `chalk.level`,
        // which leaked this module's choice into every other chalk user.
        const chalk = new Chalk({
            level: (options.color ?? resolveColor()) ? 1 : 0,
        });
        this.failOnBad = failOnBad;
        this.sink =
            options.sink ?? ((line) => process.stdout.write(line + '\n'));
        this.symbols = options.symbols ?? resolveSymbols();
        // Colorblind-safe by construction. Red/green is the pair deuteranopia
        // and protanopia collapse — together the most common form of color
        // vision deficiency, around 8% of men — so success is CYAN, not green.
        // Cyan/yellow/red stay mutually distinguishable under both, and differ
        // in lightness as well as hue: under protanopia red darkens toward
        // brown while yellow stays bright, so `bad` is bolded to widen that gap
        // rather than leaning on hue alone.
        //
        // Color is never the only channel regardless (WCAG 1.4.1): every kind
        // already carries its own symbol, so the palette is a second cue on top
        // of ✓ / ! / ✗, not the thing that distinguishes them.
        this.paint = {
            header: (text) => chalk.bold(text),
            note: (text) => chalk.dim(text),
            pending: (text) => chalk.dim(text),
            good: (text) => chalk.cyan(text),
            warning: (text) => chalk.yellow(text),
            bad: (text) => chalk.red.bold(text),
        };
        this.exit = options.exit ?? ((code) => process.exit(code));
        this.deferTranslation =
            options.deferTranslation ?? translationDeferred();
        const sink = this.sink;
        this.events =
            options.events === false
                ? undefined
                : (options.events ??
                  (eventsRequested()
                      ? (event) => sink(eventLine(event))
                      : undefined));
    }
}

/**
 * Structured terminal feedback for the locale tooling. Indentation tracks real
 * call nesting: a logger is handed down, and every emitter returns a logger one
 * level deeper rather than mutating a shared depth — so an early return or a
 * mid-scope `exit()` can't leave the indentation wrong for the rest of a run,
 * and no call site has to name a depth. Detail lines attach to the message
 * above them by logging on what that message returned.
 */
export default class Log {
    private readonly run: Run;
    private readonly depth: number;
    /** The logger this one was opened from, so a lazy header can flush its
     *  ancestors' headers before its own line. */
    private readonly parent: Log | undefined;
    /** This logger's unprinted `scope()` header, if it has one. */
    private header: { message: string; printed: boolean } | undefined;
    /** The check this logger reports for, inherited by everything below it. */
    private readonly checkId: CheckId | undefined;
    /** Whether this logger elaborates a line above it, so what it reports is
     *  part of that finding rather than one of its own. */
    private readonly detail: boolean;

    /** Everything after `options` is how `deeper()`/`scope()` make a child;
     *  callers pass neither. */
    constructor(
        failOnBad = false,
        options: LogOptions = {},
        run?: Run,
        depth = 0,
        parent?: Log,
        header?: string,
        checkId?: CheckId,
        detail = false,
    ) {
        this.run = run ?? new Run(failOnBad, options);
        this.detail = detail;
        this.depth = depth;
        this.parent = parent;
        this.checkId = checkId;
        this.header =
            header === undefined
                ? undefined
                : { message: header, printed: false };
    }

    /** Number of errors reported anywhere in this run, which is what start.ts
     *  turns into the process exit code. */
    get errorCount(): number {
        return this.run.badCount;
    }

    /** Every problem reported in this run so far, tagged with its check. */
    get findings(): readonly FindingEvent[] {
        return this.run.findings;
    }

    /** A logger one level deeper, sharing this run's error count and sink. */
    private deeper(): Log {
        return new Log(
            this.run.failOnBad,
            {},
            this.run,
            this.depth + 1,
            this,
            undefined,
            this.checkId,
            true,
        );
    }

    /** The same logger, reporting for a check: every problem logged through it,
     *  or anything opened from it, is grouped under that check in the summary. */
    check(id: CheckId): Log {
        return new Log(
            this.run.failOnBad,
            {},
            this.run,
            this.depth,
            this,
            undefined,
            id,
            this.detail,
        );
    }

    /** Say which locale the work that follows belongs to. */
    setLocale(locale: string | undefined): void {
        this.run.locale = locale;
        if (locale !== undefined) this.event({ type: 'locale', locale });
    }

    /** Send a structured event, if anyone asked for them. Prints nothing. */
    event(event: L10nEvent): void {
        // Stamped with the current locale, so an event from code that doesn't
        // know which locale it is serving (the translator) still lands on its row.
        const locale = this.run.locale;
        this.run.events?.(
            event.type !== 'locale' &&
                event.locale === undefined &&
                locale !== undefined
                ? { ...event, locale }
                : event,
        );
    }

    /** A unit of work began: an event for a live board, nothing on screen. */
    phase(phase: string, total?: number): void {
        this.event(
            total === undefined
                ? { type: 'phase', locale: this.run.locale, phase }
                : { type: 'phase', locale: this.run.locale, phase, total },
        );
    }

    /** Progress within the current phase, for a live board. */
    progress(done: number, total: number): void {
        this.event({ type: 'progress', locale: this.run.locale, done, total });
    }

    private record(severity: 'bad' | 'warning', message: string): void {
        if (this.detail) return;
        const finding: FindingEvent = {
            type: 'finding',
            check: this.checkId ?? 'other',
            severity,
            message: message.split('\n')[0] ?? message,
        };
        if (this.run.locale !== undefined) finding.locale = this.run.locale;
        this.run.findings.push(finding);
        this.event(finding);
    }

    /** Print this logger's header, and its ancestors', if they haven't been.
     *  Deferring them is what keeps a unit of work that reported nothing from
     *  printing a header with nothing under it. */
    private printHeaders(): void {
        this.parent?.printHeaders();
        if (this.header !== undefined && !this.header.printed) {
            this.header.printed = true;
            this.write('header', this.header.message, this.depth - 1);
        }
    }

    private write(kind: LogKind, message: string, depth: number): void {
        const indent = '  '.repeat(depth);
        const symbol = this.run.symbols[kind];
        const paint = this.run.paint[kind];
        // Symbol and message are painted together so the line reads as one
        // thing; continuation lines hang under the message, not the symbol.
        const hang = ' '.repeat(symbol.length + 1);
        message.split('\n').forEach((line, index) => {
            this.run.sink(
                indent + paint(index === 0 ? `${symbol} ${line}` : hang + line),
            );
        });
    }

    private emit(kind: LogKind, message: string): Log {
        this.printHeaders();
        this.write(kind, message, this.depth);
        return this.deeper();
    }

    /** Open a nesting unit. Everything logged on the returned logger indents
     *  under `message` — but the header itself only prints if something
     *  actually logs, so a check that found nothing stays silent. */
    scope(message: string): Log {
        return new Log(
            this.run.failOnBad,
            {},
            this.run,
            this.depth + 1,
            this,
            message,
            this.checkId,
        );
    }

    /** One level deeper with no header, for detail under a message. */
    indent(): Log {
        return this.deeper();
    }

    say(message: string): Log {
        return this.emit('note', message);
    }

    /** Work that has started and whose result comes on a later line. */
    pending(message: string): Log {
        return this.emit('pending', message);
    }

    good(message: string): Log {
        return this.emit('good', message);
    }

    warning(message: string): Log {
        this.record('warning', message);
        return this.emit('warning', message);
    }

    bad(message: string): Log {
        // Only translation waits for a release. A free fix, like the missing key
        // that crashes a page, is still an error, so dev always has placeholders.
        if (
            this.run.deferTranslation &&
            this.checkId !== undefined &&
            Checks[this.checkId].fix === 'translate'
        )
            return this.warning(
                message.replace(
                    /^.*/,
                    (line) => `${line} (translated at release)`,
                ),
            );
        this.run.badCount++;
        this.record('bad', message);
        const child = this.emit('bad', message);
        if (this.run.failOnBad) this.run.exit(1);
        return child;
    }

    /** Print a line in a kind's style without reporting anything: no error is
     *  counted and no finding recorded. For a summary *of* the findings. */
    print(kind: LogKind, message: string, depth = 0): void {
        this.write(kind, message, this.depth + depth);
    }

    /** Report a fatal problem and end the run. Counted like any other error. */
    exit(message: string): never {
        this.run.badCount++;
        this.record('bad', message);
        this.emit('bad', message);
        return this.run.exit(1);
    }
}

/** A logger that gathers its lines instead of printing them, with color off —
 *  the seam unit tests assert against. */
export function collectingLog(
    failOnBad = false,
    options: LogOptions = {},
): { log: Log; lines: string[] } {
    const lines: string[] = [];
    return {
        log: new Log(failOnBad, {
            color: false,
            ...options,
            sink: (line) => lines.push(line),
        }),
        lines,
    };
}
