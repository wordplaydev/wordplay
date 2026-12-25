import { expect, test } from 'vitest';
import { arrivals, Seen, signature } from './changed';

type Doc = { id: string };

function snapshot(changes: { type: string; id: string }[], all: string[] = []) {
    return {
        docChanges: () =>
            changes.map(({ type, id }) => ({ type, doc: { id } })),
        forEach: (visit: (doc: Doc) => void) =>
            all.map((id) => ({ id })).forEach(visit),
    };
}

const ids = (docs: Doc[]) => docs.map((doc) => doc.id);

test('a snapshot yields what it added or modified, not what it removed', () => {
    expect(
        ids(
            arrivals(
                snapshot([
                    { type: 'added', id: 'a' },
                    { type: 'modified', id: 'b' },
                    { type: 'removed', id: 'c' },
                ]),
            ),
        ),
    ).toEqual(['a', 'b']);
    expect(arrivals(snapshot([]))).toEqual([]);
});

test('a document declined earlier is handed over again, once', () => {
    const all = ['a', 'b', 'c'];
    // Unchanged, but deferred: it comes back. One that is not held any more
    // does not, and one that changed as well is not handed over twice.
    expect(ids(arrivals(snapshot([], all), new Set(['b'])))).toEqual(['b']);
    expect(ids(arrivals(snapshot([], all), new Set(['gone'])))).toEqual([]);
    expect(
        ids(
            arrivals(
                snapshot([{ type: 'modified', id: 'b' }], all),
                new Set(['b']),
            ),
        ),
    ).toEqual(['b']);
});

test('a fingerprint follows content, not identity', () => {
    expect(signature({ id: 'a', code: 'x' })).toBe(
        signature({ id: 'a', code: 'x' }),
    );
    expect(signature({ id: 'a', code: 'x' })).not.toBe(
        signature({ id: 'a', code: 'y' }),
    );
    // Same length, different text.
    expect(signature({ code: 'ab' })).not.toBe(signature({ code: 'ba' }));
    expect(signature(undefined)).toBe(signature(undefined));
});

type Row = { id: string; code: string };

test('one write among thirty rows is one row to handle', () => {
    const seen = new Seen<Row>((row) => row.id);
    const rows: Row[] = Array.from({ length: 30 }, (_, index) => ({
        id: `p${index}`,
        code: 'hi',
    }));
    // The first read handles everything.
    expect(seen.changed(rows)).toHaveLength(30);
    // The same rows again: nothing.
    expect(seen.changed(rows.map((row) => ({ ...row })))).toEqual([]);
    // One classmate saves.
    const next = rows.map((row) =>
        row.id === 'p7' ? { ...row, code: 'hello' } : row,
    );
    expect(seen.changed(next)).toEqual([{ id: 'p7', code: 'hello' }]);
});

test("this device's own write is not handled when it echoes back", () => {
    const seen = new Seen<Row>((row) => row.id);
    seen.changed([{ id: 'a', code: '1' }]);
    seen.note({ id: 'a', code: '2' });
    expect(seen.changed([{ id: 'a', code: '2' }])).toEqual([]);
    // Another tab's write to the same row still is.
    expect(seen.changed([{ id: 'a', code: '3' }])).toEqual([
        { id: 'a', code: '3' },
    ]);
});

test('a row that went away and came back is handled again', () => {
    const seen = new Seen<Row>((row) => row.id);
    const row = { id: 'a', code: '1' };
    seen.changed([row]);
    expect(seen.changed([])).toEqual([]);
    expect(seen.changed([row])).toEqual([row]);
    seen.forget('a');
    expect(seen.changed([row])).toEqual([row]);
});
