import type Dexie from 'dexie';

/**
 * End a database's unfinished transactions when the browser sets its page aside
 * for the Back button.
 *
 * WebKit freezes such a page with its transactions still open, and one that can
 * write then blocks every later page's use of the same tables for as long as the
 * frozen page is kept (seen in Safari on iOS 27.3 and macOS 27.3). They are
 * aborted because `commit()` is refused outside a request's own callback; a page
 * that closes normally loses its unfinished transactions in the same way.
 */
export function endTransactionsOnLeave(db: Dexie) {
    if (typeof window === 'undefined') return;

    const unfinished = new Set<IDBTransaction>();

    db.use({
        stack: 'dbcore',
        name: 'endTransactionsOnLeave',
        create: (core) => ({
            ...core,
            transaction: (...request) => {
                const transaction = core.transaction(...request);
                if (transaction instanceof IDBTransaction) {
                    const finished = () => unfinished.delete(transaction);
                    unfinished.add(transaction);
                    transaction.addEventListener('complete', finished);
                    transaction.addEventListener('abort', finished);
                }
                return transaction;
            },
        }),
    });

    window.addEventListener('pagehide', (event) => {
        if (!event.persisted) return;
        for (const transaction of unfinished)
            try {
                transaction.abort();
            } catch {
                // It finished before its event arrived, so it blocks nobody.
            }
        unfinished.clear();
    });
}
