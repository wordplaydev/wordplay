/**
 * The pure half of a release: what the next version is, how CHANGELOG.md and
 * the package files say so, and how `dev`'s unreleased entries survive the
 * release being merged back into it. No I/O, so every rule is tested directly.
 */
import { must } from '#util/nullable.ts';
import {
    parseChangelog,
    UnreleasedHeading,
    UnreleasedVersion,
} from '../updates';

export type Bump = 'major' | 'minor' | 'patch';

/** Whether a word names a bump, for parsing a flag or a workflow input. */
export function isBump(word: string): word is Bump {
    return word === 'major' || word === 'minor' || word === 'patch';
}

/** A dated release heading, as `scripts/updates.ts` recognizes one. */
const ReleaseHeading = /^## \d+\.\d+\.\d+( - \d{4}-\d{2}-\d{2})?$/;

/** A bullet under `### Added`, `### Changed`, …, in the Unreleased section. */
export type UnreleasedSummary = {
    /** Every bullet line, as written. */
    entries: string[];
    /** Whether anything was added, which is what makes a release minor. */
    added: boolean;
};

/** What is waiting to be released, or undefined when nothing is. */
export function getUnreleased(
    changelog: string,
): UnreleasedSummary | undefined {
    const unreleased = parseChangelog(changelog, { unreleased: true }).find(
        (update) => update.version === UnreleasedVersion,
    );
    if (unreleased === undefined) return undefined;
    const { lines } = splitUnreleased(changelog);
    const entries = lines.filter((line) => line.startsWith('- '));
    if (entries.length === 0) return undefined;
    return { entries, added: unreleased.changes.added.length > 0 };
}

/** Minor when something was added, patch otherwise: a fix or a change is not
 *  a new thing a creator can do. Major is only ever chosen by a person. */
export function inferBump(unreleased: UnreleasedSummary): Bump {
    return unreleased.added ? 'minor' : 'patch';
}

/** Whether version `a` comes after version `b`. */
export function isNewer(a: string, b: string): boolean {
    const parts = (version: string) => version.split('.').map(Number);
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < 3; i++) {
        const difference = (x[i] ?? 0) - (y[i] ?? 0);
        if (difference !== 0) return difference > 0;
    }
    return false;
}

export function nextVersion(version: string, bump: Bump): string {
    const match = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (match === null) throw new Error(`"${version}" is not a version.`);
    const [major, minor, patch] = match.slice(1).map(Number);
    const [a, b, c] = [
        must(major, 'major'),
        must(minor, 'minor'),
        must(patch, 'patch'),
    ];
    return bump === 'major'
        ? `${a + 1}.0.0`
        : bump === 'minor'
          ? `${a}.${b + 1}.0`
          : `${a}.${b}.${c + 1}`;
}

/**
 * The lines of one released version's section, without its heading, for the
 * notes of a GitHub release; undefined when no section has that version.
 */
export function getRelease(
    changelog: string,
    version: string,
): string | undefined {
    const all = changelog.split('\n');
    const heading = all.findIndex(
        (line) =>
            ReleaseHeading.test(line) &&
            line.slice(3).split(' ')[0] === version,
    );
    if (heading < 0) return undefined;
    const next = all.findIndex(
        (line, index) =>
            index > heading &&
            (ReleaseHeading.test(line) || line.trim() === UnreleasedHeading),
    );
    const lines = tidy(all.slice(heading + 1, next < 0 ? all.length : next));
    return lines.length > 0 ? lines.join('\n') : undefined;
}

/** The file around its Unreleased section: everything before the heading, the
 *  section's lines (without the heading), and everything from the next release
 *  heading on. A file with no Unreleased heading has an empty section just
 *  above its first release. */
function splitUnreleased(changelog: string): {
    before: string[];
    lines: string[];
    after: string[];
} {
    const all = changelog.split('\n');
    const heading = all.findIndex((line) => line.trim() === UnreleasedHeading);
    const firstRelease = all.findIndex((line) => ReleaseHeading.test(line));
    if (heading < 0) {
        const at = firstRelease < 0 ? all.length : firstRelease;
        return { before: all.slice(0, at), lines: [], after: all.slice(at) };
    }
    const next = all.findIndex(
        (line, index) => index > heading && ReleaseHeading.test(line),
    );
    const end = next < 0 ? all.length : next;
    return {
        before: all.slice(0, heading),
        lines: all.slice(heading + 1, end),
        after: all.slice(end),
    };
}

/** Lay a section back out with exactly one blank line around each heading and
 *  none at its ends, so stamping and rebasing never accumulate blank lines. */
function tidy(lines: string[]): string[] {
    const out: string[] = [];
    for (const line of lines) {
        if (line.trim() === '' && (out.length === 0 || out.at(-1) === ''))
            continue;
        out.push(line);
    }
    while (out.at(-1) === '') out.pop();
    return out;
}

/** Join the parts with an empty Unreleased section, or one holding `lines`. */
function assemble(before: string[], lines: string[], after: string[]): string {
    const section = tidy(lines);
    return [
        ...tidy(before),
        '',
        UnreleasedHeading,
        '',
        ...(section.length > 0 ? [...section, ''] : []),
        ...after,
    ].join('\n');
}

/**
 * Date the Unreleased entries as `version`, leaving an empty Unreleased section
 * above them for the next release's entries.
 */
export function stampChangelog(
    changelog: string,
    version: string,
    date: string,
): string {
    const { before, lines, after } = splitUnreleased(changelog);
    if (!lines.some((line) => line.startsWith('- ')))
        throw new Error('There is nothing under "## Unreleased" to release.');
    return assemble(
        before,
        [],
        [`## ${version} - ${date}`, '', ...tidy(lines), '', ...after],
    );
}

/**
 * CHANGELOG.md for `dev` after a release is merged back into it.
 *
 * Git can't be trusted with this: entries `dev` gained while the release was
 * being reviewed sit in the same section the release dated, and a clean textual
 * merge files them under the released version, which is a claim that they
 * shipped. So the released history is taken whole from `main`, and the
 * Unreleased section from `dev`, less whatever the release dated.
 */
export function rebaseUnreleased(released: string, dev: string): string {
    // Only the newest release: an older one can hold the same words (the
    // changelog repeats boilerplate lines), and that entry still hasn't shipped.
    const { after: releases } = splitUnreleased(released);
    const second = releases.findIndex(
        (line, index) => index > 0 && ReleaseHeading.test(line),
    );
    const shipped = new Set(
        (second < 0 ? releases : releases.slice(0, second)).filter((line) =>
            line.startsWith('- '),
        ),
    );
    const pending = splitUnreleased(dev).lines.filter(
        (line) => !(line.startsWith('- ') && shipped.has(line)),
    );
    // A subsection heading whose bullets all shipped says nothing now.
    const kept = pending.filter((line, index) => {
        if (!/^### /.test(line)) return true;
        const rest = pending.slice(index + 1);
        const end = rest.findIndex((next) => /^### /.test(next));
        return (end < 0 ? rest : rest.slice(0, end)).some((next) =>
            next.startsWith('- '),
        );
    });
    const { before, after } = splitUnreleased(released);
    return assemble(before, kept, after);
}

/** A package file with its own version, and npm's lockfile with both of its
 *  top-level ones, moved to `version`. Edits the lines rather than
 *  re-serializing, so nothing else in either file changes. */
export function withVersion(
    file: string,
    from: string,
    to: string,
    kind: 'package' | 'lockfile',
): string {
    const line = `"version": "${from}"`;
    // package.json's is the first; the lockfile's are the root's and
    // `packages[""]`'s, which are the first two, before any dependency.
    const count = kind === 'package' ? 1 : 2;
    let replaced = 0;
    const result = file.replace(new RegExp(escape(line), 'g'), (match) =>
        replaced++ < count ? `"version": "${to}"` : match,
    );
    if (replaced < count)
        throw new Error(
            `Expected ${count} "version": "${from}" line(s) in the ${kind}, found ${replaced}.`,
        );
    return result;
}

function escape(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
