import { browser } from '$app/env';
import { endTransactionsOnLeave } from '#db/endTransactionsOnLeave.ts';
import Dexie, { type Table } from 'dexie';
import { get, writable, type Writable } from 'svelte/store';
import {
    isMachineTranslated,
    isRevised,
    isUnwritten,
} from '#locale/LocaleText.ts';
import { withoutAnnotations } from '#locale/withoutAnnotations.ts';

interface LocaleEdit {
    /** BCP-47 locale string the edit targets (e.g. "fr-FR"). */
    locale: string;
    /** Serialized LocalePath, e.g. "ui.localize.button.edit", or a tutorial path. */
    path: string;
    /** The revised text, or the whole revised list for a path whose value is a
     *  list a locale writes for itself — today only a glossary term's `forms`.
     *  A list is one thing a translator edits, so it is one edit: two edits in
     *  one bundle can't then fight over the same index. The value isn't indexed
     *  and an array is structured-cloneable, so this needs no Dexie version. */
    value: string | string[];
    /** The official text this replaced, when there was any. A tutorial's paths
     *  are positions, so this is how the server tells whether a line has moved.
     *  Absent from edits saved before it was kept. */
    source?: string;
}

/** A machine translation someone read and approved as it is. */
interface LocaleReview {
    locale: string;
    path: string;
    /** The text they approved, so it can't vouch for a later one. */
    text: string;
}

export class LocalizationDexie extends Dexie {
    edits!: Table<LocaleEdit, [string, string]>;
    reviews!: Table<LocaleReview, [string, string]>;

    constructor() {
        super('wordplay-localization');
        endTransactionsOnLeave(this);
        // v1 used `path` as the primary key, with no locale dimension.
        this.version(1).stores({ edits: 'path' });
        // Dexie doesn't allow changing a table's primary key in-place, so we
        // drop the table at v2 and recreate it with a composite [locale, path]
        // key at v3. In-flight edits are local and ephemeral; a contributor
        // who's mid-bundle just re-enters them.
        this.version(2).stores({ edits: null });
        // v3 keys edits by [locale, path] so a contributor reviewing one
        // locale can't overwrite an in-progress edit they made under a
        // different one.
        this.version(3).stores({ edits: '[locale+path], locale' });
        this.version(4).stores({ reviews: '[locale+path], locale' });
    }
}

/** Reactive store mirroring all locally-saved locale edits, keyed by locale
 *  string → map of (path → value). Components read the inner map for the
 *  active locale so edits made under one locale don't appear under another. */
export const localeEdits = writable<
    Map<string, Map<string, string | string[]>>
>(new Map());

/** The official text each saved edit replaced: locale → path → text. */
export const localeEditSources = writable<ByLocale<string>>(new Map());

/** Machine translations approved on this device: locale → path → the text approved. */
export const localeReviews = writable<ByLocale<string>>(new Map());

/** Values for each locale's paths. */
type ByLocale<Value> = Map<string, Map<string, Value>>;

/** A copy of `map` with the value at a locale's path set, or removed when undefined. */
function withValue<Value>(
    map: ByLocale<Value>,
    locale: string,
    path: string,
    value: Value | undefined,
): ByLocale<Value> {
    const next = new Map(map);
    const inner = new Map(next.get(locale) ?? []);
    if (value === undefined) inner.delete(path);
    else inner.set(path, value);
    if (inner.size === 0) next.delete(locale);
    else next.set(locale, inner);
    return next;
}

let db: LocalizationDexie | undefined;

if (browser) {
    db = new LocalizationDexie();
    db.edits.toArray().then((all) => {
        let edits: ByLocale<string | string[]> = new Map();
        let sources: ByLocale<string> = new Map();
        for (const { locale, path, value, source } of all) {
            edits = withValue(edits, locale, path, value);
            sources = withValue(sources, locale, path, source);
        }
        localeEdits.set(edits);
        localeEditSources.set(sources);
    });
    db.reviews.toArray().then((all) => {
        let reviews: ByLocale<string> = new Map();
        for (const { locale, path, text } of all)
            reviews = withValue(reviews, locale, path, text);
        localeReviews.set(reviews);
    });
}

/**
 * Every locale edit and approval held on this device, for an account export (#152).
 *
 * Read from the tables rather than from the stores, because the stores are
 * filled asynchronously on first load and an export run before that finishes
 * would quietly report none. This work exists on exactly one device and in no
 * cloud record, so silently exporting nothing would be the worst kind of loss.
 */
export async function allLocaleEdits(): Promise<(LocaleEdit | LocaleReview)[]> {
    return db
        ? [...(await db.edits.toArray()), ...(await db.reviews.toArray())]
        : [];
}

/** Remove every edit and approval for `locale`, or for every locale if none is given. */
export async function deleteAllLocaleEdits(locale?: string): Promise<void> {
    if (!db) return;
    if (locale === undefined) {
        for (const store of [localeEdits, localeEditSources, localeReviews])
            store.set(new Map());
        await Promise.all([db.edits.clear(), db.reviews.clear()]);
    } else {
        const without = <Value>(map: ByLocale<Value>) =>
            new Map([...map].filter(([each]) => each !== locale));
        localeEdits.update(without);
        localeEditSources.update(without);
        localeReviews.update(without);
        await Promise.all(
            [db.edits, db.reviews].map((table) =>
                table.where('locale').equals(locale).delete(),
            ),
        );
    }
}

/** What became of a localization edit, for the feedback beside the field that made it. `at`
 *  tells two identical results apart, so saving the same text twice still confirms twice. */
export type LocaleEditResult = {
    kind: 'saved' | 'reverted' | 'approved' | 'failed';
    /** The text that was saved or approved, or that is back after a revert. */
    text: string;
    at: number;
};

/** Run a durable write after an optimistic store update, and put the store back if the write
 *  fails, so the page never shows an edit that a reload would lose. */
export async function durably<Value>(
    write: () => Promise<unknown>,
    before: ByLocale<Value>,
    store: Writable<ByLocale<Value>>,
): Promise<void> {
    try {
        await write();
    } catch (error) {
        store.set(before);
        throw error;
    }
}

export async function deleteLocaleEdit(
    locale: string,
    path: string,
): Promise<void> {
    if (!db) return;
    const edits = db.edits;
    const before = get(localeEdits);
    localeEdits.update((map) => withValue(map, locale, path, undefined));
    await durably(() => edits.delete([locale, path]), before, localeEdits);
    localeEditSources.update((map) => withValue(map, locale, path, undefined));
}

export async function saveLocaleEdit(
    locale: string,
    path: string,
    value: string | string[],
    /** The official text it replaces, if there is any. */
    source?: string,
): Promise<void> {
    if (!db) return;
    const edits = db.edits;
    const before = get(localeEdits);
    // Update the store immediately so the UI reacts without waiting for Dexie.
    localeEdits.update((map) => withValue(map, locale, path, value));
    await durably(
        () =>
            edits.put({
                locale,
                path,
                value,
                ...(source !== undefined && { source }),
            }),
        before,
        localeEdits,
    );
    localeEditSources.update((map) => withValue(map, locale, path, source));
}

/** What an approval covers: everything at a path, as one text without write status. */
export function textToApprove(value: string | string[]): string {
    return withoutAnnotations(
        Array.isArray(value) ? value.join('\n\n') : value,
    );
}

/** Whether a text is a machine translation that is ready to approve. Text that
 *  is unwritten, or out of date with its English, still needs writing. */
export function isApprovable(value: string | string[]): boolean {
    const paragraphs = (Array.isArray(value) ? value : [value]).flatMap(
        (text) => text.split('\n\n'),
    );
    return (
        paragraphs.some(isMachineTranslated) &&
        !paragraphs.some((text) => isUnwritten(text) || isRevised(text))
    );
}

/**
 * Whether the text at a path has been approved and is still the same text. A
 * list can be approved whole from the workspace or an element at a time where
 * each appears, so either counts for the other.
 */
export function isApproved(
    reviews: ReadonlyMap<string, string> | undefined,
    path: string,
    value: string | string[],
): boolean {
    if (reviews === undefined) return false;
    if (reviews.get(path) === textToApprove(value)) return true;
    if (Array.isArray(value))
        return (
            isApprovable(value) &&
            value.every(
                (text, index) =>
                    !isMachineTranslated(text) ||
                    reviews.get(`${path}.${index}`) === textToApprove(text),
            )
        );
    const list = /^(.+)\.\d+$/.exec(path)?.[1];
    return (
        list !== undefined &&
        (reviews.get(list)?.split('\n\n').includes(textToApprove(value)) ??
            false)
    );
}

/** Record that the text at `path` was read and is good as it is. */
export async function approveLocaleText(
    locale: string,
    path: string,
    value: string | string[],
): Promise<LocaleEditResult> {
    const text = textToApprove(value);
    const before = get(localeReviews);
    localeReviews.update((map) => withValue(map, locale, path, text));
    try {
        await durably(
            async () => db?.reviews.put({ locale, path, text }),
            before,
            localeReviews,
        );
        return { kind: 'approved', text, at: Date.now() };
    } catch {
        return { kind: 'failed', text, at: Date.now() };
    }
}

/** Take back an approval. */
export async function unapproveLocaleText(
    locale: string,
    path: string,
): Promise<void> {
    const before = get(localeReviews);
    localeReviews.update((map) => withValue(map, locale, path, undefined));
    await durably(
        async () => db?.reviews.delete([locale, path]),
        before,
        localeReviews,
    );
}

/**
 * Save `text` as the edit at `path`, or remove the edit when `text` is the official text again,
 * and say what happened. Undefined means nothing changed, which a field that commits on blur
 * hits constantly and should not confirm.
 */
export async function commitLocaleEdit(
    locale: string,
    path: string,
    text: string,
    /** The official text, or undefined when the locale has none (a term it added itself). */
    official: string | undefined,
    current: string | undefined,
): Promise<LocaleEditResult | undefined> {
    const reverting = official !== undefined && text === official;
    // An edit to text that has since changed is saved again, so it's known to
    // have been checked against the new text.
    const source = get(localeEditSources).get(locale)?.get(path);
    const outdated =
        current !== undefined && source !== undefined && source !== official;
    if (text === (current ?? official) && !outdated) return undefined;
    try {
        if (reverting) await deleteLocaleEdit(locale, path);
        else await saveLocaleEdit(locale, path, text, official);
        return { kind: reverting ? 'reverted' : 'saved', text, at: Date.now() };
    } catch {
        return { kind: 'failed', text, at: Date.now() };
    }
}
