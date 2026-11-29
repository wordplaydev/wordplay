import {
    changedEnglish,
    getCheckablePathKinds,
    getTutorialSources,
} from '#util/verify-locales/drift.ts';
import { readLocale } from '#util/verify-locales/localeFiles.ts';
import Log, { collectingLog } from '#util/verify-locales/Log.ts';

/** The hook's warning about en-US strings this commit reworded. Never fails
 *  the commit: the repair is a translation run, not a different commit. */
export function warnStagedDrift(): void {
    const log = new Log(false);
    const english = readLocale(collectingLog().log, 'en-US');
    if (english === undefined) return;
    const changes = changedEnglish(
        'HEAD',
        '',
        getCheckablePathKinds(english),
        getTutorialSources(),
    );
    if (changes.length === 0) return;
    const scope = log.warning(
        `l10n: ${changes.length} en-US string(s) changed meaning in this commit, so their translations now describe the old English:`,
    );
    for (const change of changes.slice(0, 10))
        scope.say(
            `${change.file} ${change.id}: ${change.previous} → ${change.current}`,
        );
    if (changes.length > 10) scope.say(`…and ${changes.length - 10} more.`);
    scope.say(
        'This does not block the commit. "npm run l10n -- fix" queues their translations ($!), for free, and a translation run redoes them.',
    );
}
