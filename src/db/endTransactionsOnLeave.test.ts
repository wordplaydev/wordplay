import Dexie, { type DBCore, type DBCoreTransaction } from 'dexie';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { endTransactionsOnLeave } from '#db/endTransactionsOnLeave.ts';
import { LocalizationDexie } from '#db/locales/LocalizationDexie.ts';
import { WordplayDexie } from '#db/WordplayDexie.ts';

class FakeTransaction extends EventTarget {
    abort = vi.fn(() => {
        this.dispatchEvent(new Event('abort'));
    });
}

let page: EventTarget;

beforeEach(() => {
    page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('IDBTransaction', FakeTransaction);
});
afterEach(() => vi.unstubAllGlobals());

function leave(persisted: boolean) {
    page.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
}

/** A database whose transactions are the fakes given, in order. */
function open(...transactions: FakeTransaction[]) {
    const db = new Dexie('test');
    let layer: Partial<DBCore> = {};
    vi.spyOn(db, 'use').mockImplementation((middleware) => {
        layer = middleware.create({
            stack: 'dbcore',
            MIN_KEY: undefined,
            MAX_KEY: undefined,
            schema: { name: 'test', tables: [] },
            table: () => {
                throw new Error('unused');
            },
            transaction: (): DBCoreTransaction => {
                const next = transactions.shift();
                if (next === undefined) throw new Error('none left');
                return next;
            },
        });
        return db;
    });
    endTransactionsOnLeave(db);
    return () => layer.transaction?.(['t'], 'readwrite');
}

test('a page kept for the Back button leaves no transaction open', () => {
    const first = new FakeTransaction();
    const second = new FakeTransaction();
    const begin = open(first, second);
    expect(begin()).toBe(first);
    begin();
    leave(true);
    expect(first.abort).toHaveBeenCalledOnce();
    expect(second.abort).toHaveBeenCalledOnce();
});

test('a finished transaction is left alone', () => {
    const done = new FakeTransaction();
    open(done)();
    done.dispatchEvent(new Event('complete'));
    leave(true);
    expect(done.abort).not.toHaveBeenCalled();
});

test('a page that is closing is left to the browser', () => {
    const transaction = new FakeTransaction();
    open(transaction)();
    leave(false);
    expect(transaction.abort).not.toHaveBeenCalled();
});

test('one that cannot be ended does not keep the others open', () => {
    const stuck = new FakeTransaction();
    stuck.abort.mockImplementation(() => {
        throw new Error('already finished');
    });
    const other = new FakeTransaction();
    const begin = open(stuck, other);
    begin();
    begin();
    leave(true);
    expect(other.abort).toHaveBeenCalledOnce();
});

test.each([
    ['the project store', () => new WordplayDexie('test')],
    ['the localization store', () => new LocalizationDexie()],
])('%s ends its transactions', (_, make) => {
    const use = vi.spyOn(Dexie.prototype, 'use');
    make();
    expect(use).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'endTransactionsOnLeave' }),
    );
    use.mockRestore();
});
