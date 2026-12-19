import {
    isListEditPath,
    parseOverrideKey,
    resolveAtPath,
    setAtPath,
} from './localeEditPaths.js';
import { splitParagraphs } from './paragraphs.js';
import { isRecord, isStringArray } from './shared/guards.js';

/**
 * Where a key in a localization bundle points, across the four kinds of file a
 * locale is written in, and what may be done to the text there: read it, replace
 * it, or approve a machine translation of it. Pure, so the root vitest project
 * can test it.
 */

/** The files a bundle may change. `locale` is the section files, merged. */
export type LocaleDocument =
    'locale' | 'tutorial' | 'tutorial-quick' | 'updates';

export type TextTarget = {
    document: LocaleDocument;
    /** Dotted path within the document, as `setAtPath` reads one. */
    path: string;
    index: number | undefined;
    /** Where in a tutorial the text is, since a tutorial is made of lists that
     *  a dotted path can't descend into. */
    tutorial: TutorialPlace | undefined;
};

type TutorialPlace = {
    act: number;
    scene: number | undefined;
    line: number | undefined;
    field: 'title' | 'subtitle' | 'dialog';
};

/** Keys are built by the client's `TutorialPath.ts`; `overrideKey.test.ts`
 *  there resolves its keys through this pattern so they can't drift apart. */
const TutorialKey =
    /^(tutorial(?:-quick)?)\.acts\.(\d+)(?:\.scenes\.(\d+)(?:\.lines\.(\d+))?)?\.(title|subtitle|dialog)$/;

/** Resolve a bundle key, or undefined when it names a tutorial but no text in one. */
export function targetOf(key: string): TextTarget | undefined {
    if (key.startsWith('updates.'))
        return {
            document: 'updates',
            ...parseOverrideKey(key.slice('updates.'.length)),
            tutorial: undefined,
        };
    if (!/^tutorial[.-]/.test(key))
        return {
            document: 'locale',
            ...parseOverrideKey(key),
            tutorial: undefined,
        };

    const match = TutorialKey.exec(key);
    if (match === null) return undefined;
    const [, prefix, act, scene, line, field] = match;
    if (field !== 'title' && field !== 'subtitle' && field !== 'dialog')
        return undefined;
    // Dialog is the only text a line has, and a line the only place with any.
    if ((field === 'dialog') !== (line !== undefined)) return undefined;
    if (field === 'subtitle' && scene === undefined) return undefined;
    return {
        document: prefix === 'tutorial' ? 'tutorial' : 'tutorial-quick',
        path: key,
        index: undefined,
        tutorial: {
            act: Number(act),
            scene: scene === undefined ? undefined : Number(scene),
            line: line === undefined ? undefined : Number(line),
            field,
        },
    };
}

const Marks = /^(?:\$[?!~])+/;

/** Text without the write status in front of it. */
export function withoutMark(text: string): string {
    return text.replace(Marks, '');
}

function markOf(text: string): string {
    return Marks.exec(text)?.[0] ?? '';
}

/** Whitespace is collapsed because an editor trims and joins paragraphs, which
 *  says nothing about whether the words are the same ones. */
function sameText(a: string, b: string): boolean {
    const plain = (text: string) =>
        text
            .replace(/\$[?!~]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    return plain(a) === plain(b);
}

/** The record or list holding a tutorial target's text. */
function tutorialHolder(
    root: Record<string, unknown>,
    { act, scene, line }: TutorialPlace,
): unknown {
    const inList = (parent: unknown, key: string, index: number) => {
        const list = isRecord(parent) ? parent[key] : undefined;
        return Array.isArray(list) ? list[index] : undefined;
    };
    const inAct = inList(root, 'acts', act);
    if (scene === undefined) return inAct;
    const inScene = inList(inAct, 'scenes', scene);
    return line === undefined ? inScene : inList(inScene, 'lines', line);
}

/** A dialog line is its speaker, their emotion, and then its paragraphs. */
const DialogStart = 2;

/** The paragraphs at a target, marks included, or undefined if it has no text. */
function paragraphsAt(
    root: Record<string, unknown>,
    { path, index, tutorial }: TextTarget,
): string[] | undefined {
    let value: unknown;
    if (tutorial !== undefined) {
        const holder = tutorialHolder(root, tutorial);
        value =
            tutorial.field === 'dialog'
                ? isStringArray(holder)
                    ? holder.slice(DialogStart)
                    : undefined
                : isRecord(holder)
                  ? holder[tutorial.field]
                  : undefined;
    } else {
        const found = resolveAtPath(root, path);
        value =
            index !== undefined && Array.isArray(found) ? found[index] : found;
    }
    if (typeof value === 'string') return [value];
    return isStringArray(value) && value.length > 0 ? value : undefined;
}

/** The text at a target, without marks, for showing in a pull request. */
export function textAt(
    root: Record<string, unknown>,
    target: TextTarget,
): string | undefined {
    return paragraphsAt(root, target)?.map(withoutMark).join('\n\n');
}

/**
 * Replace the text at a target. Throws when there is nothing there to replace.
 *
 * An unchanged dialog paragraph keeps a `$?` or `$!`: an edit covers a whole
 * line, and fixing one paragraph doesn't translate the one beside it.
 */
export function writeText(
    root: Record<string, unknown>,
    target: TextTarget,
    value: string | string[],
): void {
    const { path, index, tutorial } = target;
    if (tutorial === undefined) {
        if (Array.isArray(value)) return setAtPath(root, path, index, value);
        const text = withoutMark(value);
        // A document edited on the page it appears on arrives as one text,
        // though the file holds a list of its paragraphs.
        const existing = resolveAtPath(root, path);
        if (
            index === undefined &&
            Array.isArray(existing) &&
            !isListEditPath(path)
        ) {
            const paragraphs = splitParagraphs(text);
            if (paragraphs.length === 0) throw new Error(`${path} has no text`);
            existing.splice(0, existing.length, ...paragraphs);
            return;
        }
        return setAtPath(root, path, index, text);
    }

    if (Array.isArray(value)) throw new Error(`${path} takes one text`);
    const before = paragraphsAt(root, target);
    const holder = tutorialHolder(root, tutorial);
    if (before === undefined) throw new Error(`${path} has no text to replace`);
    if (Array.isArray(holder)) {
        const paragraphs = splitParagraphs(value).map(withoutMark);
        if (paragraphs.length === 0) throw new Error(`${path} has no text`);
        const kept = paragraphs.map((paragraph) => {
            const old = before.find((old) => sameText(old, paragraph));
            const mark = old === undefined ? '' : markOf(old);
            return mark === '' || mark === '$~' ? paragraph : mark + paragraph;
        });
        holder.splice(DialogStart, holder.length - DialogStart, ...kept);
    } else if (isRecord(holder)) holder[tutorial.field] = withoutMark(value);
}

/** Whether the text at a target is still the text someone saw. */
export function isStillText(
    root: Record<string, unknown>,
    target: TextTarget,
    seen: string,
): boolean {
    const text = textAt(root, target);
    return text !== undefined && sameText(text, seen);
}

/**
 * Take the machine translated mark off a text someone read and approved, unless
 * it is no longer the text they read, or part of it is still waiting to be
 * written. `unmarked` is text that already had no mark.
 */
export function approveText(
    root: Record<string, unknown>,
    target: TextTarget,
    seen: string,
): 'approved' | 'unmarked' | 'changed' {
    const { path, index, tutorial } = target;
    const before = paragraphsAt(root, target);
    if (before === undefined || !isStillText(root, target, seen))
        return 'changed';
    const marks = before.map(markOf);
    if (marks.some((mark) => /[?!]/.test(mark))) return 'changed';
    if (marks.every((mark) => mark === '')) return 'unmarked';

    const after = before.map(withoutMark);
    if (tutorial?.field === 'dialog') {
        const line = tutorialHolder(root, tutorial);
        if (Array.isArray(line))
            line.splice(DialogStart, line.length - DialogStart, ...after);
    } else if (tutorial !== undefined) {
        const holder = tutorialHolder(root, tutorial);
        if (isRecord(holder)) holder[tutorial.field] = after[0];
    } else {
        const value = resolveAtPath(root, path);
        // Whole lists are changed in place: `setAtPath` only lets a locale
        // replace its own lists, and this changes no words.
        if (index === undefined && Array.isArray(value))
            value.splice(0, value.length, ...after);
        else setAtPath(root, path, index, after[0] ?? '');
    }
    return 'approved';
}
