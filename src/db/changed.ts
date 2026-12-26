/**
 * What actually changed, for listeners that used to treat every delivery as
 * everything they hold.
 *
 * A Firestore snapshot is the whole result set every time, and a device-cache
 * query re-emits every row when any row is written. Both were handled by
 * parsing all of it: one student's save had every classmate and the teacher
 * re-parse every project in the gallery. No imports, so it can sit under any
 * database without touching a page's import graph.
 */

/** As much of a Firestore snapshot as this needs. */
type Snapshot<Doc> = {
    docChanges(): readonly { type: string; doc: Doc }[];
    forEach(callback: (doc: Doc) => void): void;
};

/**
 * The documents a snapshot added or modified. Removals are the caller's.
 *
 * `deferred` names documents a handler declined earlier, because this device's
 * copy was the one to keep at the time. They are handed over again though
 * unchanged, or a copy whose save was then refused would never be replaced.
 */
export function arrivals<Doc extends { id: string }>(
    snapshot: Snapshot<Doc>,
    deferred?: ReadonlySet<string>,
): Doc[] {
    const docs: Doc[] = [];
    const taken = new Set<string>();
    for (const change of snapshot.docChanges())
        if (change.type !== 'removed') {
            docs.push(change.doc);
            taken.add(change.doc.id);
        }
    if (deferred !== undefined && deferred.size > 0)
        snapshot.forEach((doc) => {
            if (deferred.has(doc.id) && !taken.has(doc.id)) docs.push(doc);
        });
    return docs;
}

/** A short fingerprint of a stored row: its length and an FNV-1a hash of its
 *  JSON. Keeping the JSON itself would double what a project costs in memory. */
export function signature(row: unknown): string {
    const text = JSON.stringify(row) ?? '';
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return `${text.length}:${hash >>> 0}`;
}

/**
 * Remembers which rows have been handled, by id and fingerprint, and answers
 * with the ones that are new or different.
 */
export class Seen<Row> {
    private readonly known = new Map<string, string>();

    constructor(private readonly idOf: (row: Row) => string) {}

    /** Note a row as handled without asking: for one this device just wrote,
     *  whose echo from the cache says nothing it does not know. */
    note(row: Row): void {
        this.known.set(this.idOf(row), signature(row));
    }

    /** The rows not yet handled as they now are, noting them. Rows no longer
     *  present are forgotten, so one that comes back is handled again. */
    changed(rows: readonly Row[]): Row[] {
        const present = new Set<string>();
        const different: Row[] = [];
        for (const row of rows) {
            const id = this.idOf(row);
            present.add(id);
            const mark = signature(row);
            if (this.known.get(id) === mark) continue;
            this.known.set(id, mark);
            different.push(row);
        }
        for (const id of [...this.known.keys()])
            if (!present.has(id)) this.known.delete(id);
        return different;
    }

    forget(id: string): void {
        this.known.delete(id);
    }
}
