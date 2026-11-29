import {
    Checks,
    fixCommand,
    getCheck,
    type CheckId,
} from '#util/verify-locales/checks.ts';

const FixWords = {
    free: 'Repaired for free',
    translate: 'Queued for free, then redone by a (paid) translation run',
    person: 'Needs a person to decide',
    none: 'Nothing has to be done',
};

/** One check, explained. */
export function explainLines(id: CheckId): string[] {
    const info = getCheck(id);
    const command = fixCommand(info.fix);
    return [
        `${info.title} (${id})`,
        '',
        info.why,
        '',
        `Fix: ${FixWords[info.fix]}.${command === undefined ? '' : ` ${command}`}`,
        ...(info.how === undefined ? [] : [info.how]),
    ];
}

/** Every check, one line each. */
export function checkListLines(): string[] {
    const ids = Object.keys(Checks);
    const width = Math.max(...ids.map((id) => id.length));
    return [
        'Checks (npm run l10n -- explain <check>):',
        ...Object.entries(Checks).map(
            ([id, info]) => `  ${id.padEnd(width)}  ${info.title}`,
        ),
    ];
}
