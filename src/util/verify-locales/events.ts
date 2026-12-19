/**
 * The verifier's machine-readable side channel. A run started by another
 * process (`l10n`, the batch runner, a shard parent) is asked for these with
 * `WORDPLAY_LOCALES_EVENTS=1`, and prints each as one `[l10n-event] {json}`
 * line beside its ordinary output, which the parent hides and renders as a
 * board and a summary. A run a person started prints none, so its output is
 * what it always was.
 */

import { z } from 'zod';

export const EventLineMarker = '[l10n-event] ';

export const EventsEnvironment = 'WORDPLAY_LOCALES_EVENTS';

const Finding = z.object({
    type: z.literal('finding'),
    /** A check id from `checks.ts`, or `other` for an untagged report. */
    check: z.string(),
    severity: z.enum(['bad', 'warning']),
    locale: z.string().optional(),
    /** The report's first line, for the summary's examples. */
    message: z.string(),
});

export const EventSchema = z.discriminatedUnion('type', [
    /** A locale's work began; everything after belongs to it. */
    z.object({ type: z.literal('locale'), locale: z.string() }),
    /** A unit of work began, with how many items it holds if known. */
    z.object({
        type: z.literal('phase'),
        locale: z.string().optional(),
        phase: z.string(),
        total: z.number().optional(),
    }),
    /** Items done within the current phase. */
    z.object({
        type: z.literal('progress'),
        locale: z.string().optional(),
        done: z.number(),
        total: z.number(),
    }),
    /** The run's estimated spend so far, in dollars. */
    z.object({
        type: z.literal('cost'),
        locale: z.string().optional(),
        dollars: z.number(),
    }),
    Finding,
]);

export type L10nEvent = z.infer<typeof EventSchema>;
export type FindingEvent = z.infer<typeof Finding>;

export function eventLine(event: L10nEvent): string {
    return EventLineMarker + JSON.stringify(event);
}

/** The event a line carries, or undefined for an ordinary line or a torn one. */
export function parseEventLine(line: string): L10nEvent | undefined {
    const start = line.indexOf(EventLineMarker);
    if (start === -1) return undefined;
    try {
        const parsed = EventSchema.safeParse(
            JSON.parse(line.slice(start + EventLineMarker.length)),
        );
        return parsed.success ? parsed.data : undefined;
    } catch {
        return undefined;
    }
}

/** Whether this process was asked to report events. */
export function eventsRequested(env: NodeJS.ProcessEnv = process.env): boolean {
    return env[EventsEnvironment] === '1';
}
