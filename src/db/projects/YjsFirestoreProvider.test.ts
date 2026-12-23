import { describe, expect, test, vi, beforeEach } from 'vitest';

// Stub the Firestore module. We don't run a real Firestore in unit tests,
// so we record the addDoc calls and supply a no-op onSnapshot. This lets
// us assert that the provider flushed queued updates before resolving
// stop() — the data-loss path the test is here to guard.
const { batch } = vi.hoisted(() => ({
    batch: {
        delete: vi.fn(),
        commit: vi.fn(async () => undefined),
    },
}));
vi.mock('firebase/firestore', () => ({
    // Handed back through the real declaration, so the stand-in below is a
    // `Firestore` without a cast; nothing ever dereferences it.
    getFirestore: vi.fn(() => ({ type: 'firestore' })),
    collection: vi.fn(() => ({ id: 'mock-collection' })),
    // Named by its last path segment, so a test can tell references apart.
    doc: vi.fn((...segments: unknown[]) => ({
        id: String(segments[segments.length - 1]),
    })),
    addDoc: vi.fn(async () => ({ id: `doc-${Math.random()}` })),
    onSnapshot: vi.fn(() => () => undefined),
    writeBatch: vi.fn(() => batch),
}));

// The provider only uses ProjectsCollection (a const string), so the
// real database file doesn't need to load. Stub it to avoid pulling in
// the full Svelte 5 runes runtime under vitest.
vi.mock('#db/projects/ProjectsDatabase.svelte.ts', () => ({
    ProjectsCollection: 'projects',
}));

import { FirebaseError } from 'firebase/app';
import { addDoc, doc, getFirestore } from 'firebase/firestore';
import ProjectCRDT, { base64ToBytes } from './ProjectCRDT';
import { MaxPublishRetryMs } from './saveRetry';
import YjsFirestoreProvider, {
    UPDATE_DEBOUNCE_MS,
} from './YjsFirestoreProvider';

const fakeDb = getFirestore();

beforeEach(() => {
    vi.clearAllMocks();
});

describe('YjsFirestoreProvider — data-loss prevention on stop', () => {
    test('flushes pending updates before resolving stop()', async () => {
        const crdt = ProjectCRDT.fromSources(['hello']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-1',
            crdt,
            'writer-A',
        );
        provider.setAudience(true);

        // Apply a local edit — this queues an update inside the
        // provider's pendingUpdates buffer. Without the flush-on-stop
        // fix, calling stop() inside the 200ms debounce window would
        // drop this update on the floor.
        crdt.applyLocalEdit(0, 'hello', 'hello world', 'local');

        await provider.stop();

        // The queued update must have been written exactly once.
        expect(addDoc).toHaveBeenCalledTimes(1);
    });

    test('suppresses the final flush when paused (at-cap)', async () => {
        const crdt = ProjectCRDT.fromSources(['hello']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-2',
            crdt,
            'writer-A',
        );
        provider.setAudience(true);

        // Simulate the local user waiting for a concurrent-editor
        // slot. While paused the provider must NOT publish local
        // edits — the at-cap design says their edits shouldn't
        // escape the local replica. Those edits are still preserved
        // by deactivateCRDT's snapshot-to-project-doc write; this
        // path just guards against leaking through the realtime
        // subcollection in violation of the cap.
        provider.setPaused(true);
        crdt.applyLocalEdit(0, 'hello', 'hello world', 'local');

        await provider.stop();

        expect(addDoc).not.toHaveBeenCalled();
    });

    test('stop() is idempotent', async () => {
        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-3',
            crdt,
            'writer-A',
        );
        provider.setAudience(true);
        await provider.stop();
        await provider.stop();
        // Two stops, no edits — addDoc never called.
        expect(addDoc).not.toHaveBeenCalled();
    });

    test('post-stop edits are not published', async () => {
        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-4',
            crdt,
            'writer-A',
        );
        provider.setAudience(true);
        await provider.stop();

        // After stop, even local edits shouldn't queue a publish.
        // (In normal flow ProjectsDatabase.deactivateCRDT destroys
        // the Y.Doc after stop, but defense-in-depth here matters
        // in case a stray update event slips in during teardown.)
        crdt.applyLocalEdit(0, 'x', 'xy', 'local');
        expect(addDoc).not.toHaveBeenCalled();
    });

    test('writable=false skips publish entirely — read-only mode for viewers/commenters', async () => {
        // The proactive guard: when the caller knows the session
        // isn't allowed to write (isEditable returned false), the
        // provider should not even attach the local→remote listener.
        // Local edits become no-ops from Firestore's perspective, and
        // addDoc is never reached. The snapshot listener still
        // subscribes (viewers + commenters can read /updates per
        // firestore.rules) so peers' edits arrive normally.
        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-readonly',
            crdt,
            'writer-A',
            false,
        );
        provider.setAudience(true);

        crdt.applyLocalEdit(0, 'x', 'xy', 'local');
        crdt.applyLocalEdit(0, 'xy', 'xyz', 'local');
        await provider.stop();
        expect(addDoc).not.toHaveBeenCalled();
    });

    test('writable session refreshes the token and retries once on permission-denied (stale-token recovery)', async () => {
        // A long-running owner session can have its Firebase Auth token
        // expire if the event loop gets starved (Henry M.'s case: a
        // Collision feedback loop blocked the main thread past the
        // 55-minute refresh window). The provider's constructor-time
        // writable=true check says we *should* be allowed, so the first
        // permission-denied is almost always a stale-token race rather
        // than a real permission change. Force one refresh and retry
        // before giving up.
        let attempt = 0;
        vi.mocked(addDoc).mockImplementation(async () => {
            attempt++;
            if (attempt === 1)
                throw new FirebaseError(
                    'permission-denied',
                    'Missing or insufficient permissions.',
                );
            // The provider ignores the reference; `doc` is stubbed above.
            return doc(fakeDb, 'projects', 'doc-after-refresh');
        });
        const refreshAuth = vi.fn(async () => undefined);
        const consoleWarn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-refresh',
            crdt,
            'writer-A',
            true,
            refreshAuth,
        );
        provider.setAudience(true);

        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        await provider.stop();

        // Two addDoc calls: the rejected one and the retry after refresh.
        expect(addDoc).toHaveBeenCalledTimes(2);
        expect(refreshAuth).toHaveBeenCalledTimes(1);
        // No terminal warning — the retry succeeded, so the provider is
        // still happy to publish more edits.
        expect(consoleWarn).not.toHaveBeenCalled();

        consoleWarn.mockRestore();
    });

    test('writable session that fails a second permission-denied after refresh is terminal', async () => {
        // If the refresh+retry path ALSO comes back with
        // permission-denied, the verdict is real (collaborator was
        // actually removed, account state changed, etc.) and we should
        // fall back to the existing terminal behavior. One refresh per
        // session — no infinite refresh loop.
        vi.mocked(addDoc).mockImplementation(async () => {
            throw new FirebaseError(
                'permission-denied',
                'Missing or insufficient permissions.',
            );
        });
        const refreshAuth = vi.fn(async () => undefined);
        const consoleWarn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-real-deny',
            crdt,
            'writer-A',
            true,
            refreshAuth,
        );
        provider.setAudience(true);

        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        await provider.stop();

        // Two addDoc calls: the initial reject + retry-after-refresh
        // that also rejects. After that, terminal.
        expect(addDoc).toHaveBeenCalledTimes(2);
        expect(refreshAuth).toHaveBeenCalledTimes(1);
        // Single terminal warning after the retry also fails.
        expect(consoleWarn).toHaveBeenCalledTimes(1);

        consoleWarn.mockRestore();
    });

    test('non-writable session does NOT refresh on permission-denied (no point — rule will still deny)', async () => {
        // A viewer/commenter who somehow slipped past the writable
        // gate and emitted an update should fail closed without
        // burning a token refresh. Refresh wouldn't change the rule's
        // verdict and would unnecessarily round-trip auth.
        vi.mocked(addDoc).mockImplementation(async () => {
            throw new FirebaseError(
                'permission-denied',
                'Missing or insufficient permissions.',
            );
        });
        const refreshAuth = vi.fn(async () => undefined);
        const consoleWarn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-readonly-deny',
            crdt,
            'writer-A',
            false, // writable=false — we already know the rule will deny
            refreshAuth,
        );
        provider.setAudience(true);

        // writable=false means the provider never attached its
        // local→remote listener, so a CRDT edit doesn't produce an
        // addDoc to refuse. Verify that's still the case.
        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        await provider.stop();
        expect(addDoc).not.toHaveBeenCalled();
        expect(refreshAuth).not.toHaveBeenCalled();
        expect(consoleWarn).not.toHaveBeenCalled();

        consoleWarn.mockRestore();
    });

    test('permission-denied is terminal — no retry, no console.error spam', async () => {
        // Reproduces the production-log issue: a viewer/commenter
        // session typed into a project they didn't own; every flush
        // tried to addDoc and Firestore rules rejected each one.
        // Pre-fix, the catch re-queued the bytes and re-scheduled,
        // producing one error per keystroke for the rest of the
        // session.
        vi.mocked(addDoc).mockImplementation(async () => {
            throw new FirebaseError(
                'permission-denied',
                'Missing or insufficient permissions.',
            );
        });
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const consoleWarn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-5',
            crdt,
            'writer-A',
        );
        provider.setAudience(true);

        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        await provider.stop();
        // First edit attempted once and refused.
        expect(addDoc).toHaveBeenCalledTimes(1);
        // Logged as a single warning, never as a recurring error.
        expect(consoleWarn).toHaveBeenCalledTimes(1);
        expect(consoleError).not.toHaveBeenCalled();

        consoleError.mockRestore();
        consoleWarn.mockRestore();
    });
});

describe('YjsFirestoreProvider — publishing only to someone', () => {
    test('an editor working alone writes no update documents', async () => {
        vi.useFakeTimers();
        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-solo',
            crdt,
            'writer-A',
        );

        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS * 3);
        crdt.applyLocalEdit(0, 'xa', 'xab', 'local');
        await provider.stop();

        expect(addDoc).not.toHaveBeenCalled();
        vi.useRealTimers();
    });

    test('whoever arrives first is sent everything typed alone, once', async () => {
        vi.useFakeTimers();
        const sent: string[] = [];
        vi.mocked(addDoc).mockImplementation(async (_, data) => {
            const bytes: unknown =
                typeof data === 'object' && data !== null && 'bytes' in data
                    ? data.bytes
                    : undefined;
            if (typeof bytes === 'string') sent.push(bytes);
            return doc(fakeDb, 'projects', `update-${sent.length}`);
        });
        const crdt = ProjectCRDT.fromSources(['x']);
        // The newcomer loaded the project before anything was typed.
        const newcomer = ProjectCRDT.fromSnapshot(crdt.encode());
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-joined',
            crdt,
            'writer-A',
        );

        crdt.applyLocalEdit(0, 'x', 'x alone', 'local');
        await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS * 2);
        expect(sent).toHaveLength(0);

        // Arrival publishes at once, not after the gathering window.
        provider.setAudience(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toHaveLength(1);

        // Typed with company: three edits inside the window are one write.
        crdt.applyLocalEdit(0, 'x alone', 'x alone t', 'local');
        crdt.applyLocalEdit(0, 'x alone t', 'x alone to', 'local');
        crdt.applyLocalEdit(0, 'x alone to', 'x alone together', 'local');
        await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS - 1);
        expect(sent).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(sent).toHaveLength(2);

        // What was published is enough for the newcomer to hold it all.
        for (const bytes of sent)
            newcomer.applyRemoteUpdate(base64ToBytes(bytes));
        expect(newcomer.getCode(0)).toBe('x alone together');

        // Alone again: nothing more. And a second arrival with nothing typed
        // in between publishes nothing.
        provider.setAudience(false);
        provider.setAudience(true);
        await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS * 3);
        expect(sent).toHaveLength(2);

        await provider.stop();
        vi.useRealTimers();
    });

    test('an update that depends on edits made alone is no use without them', () => {
        // Why arrival publishes the whole document: a later update alone
        // leaves the newcomer showing nothing new.
        const author = ProjectCRDT.fromSources(['x']);
        const newcomer = ProjectCRDT.fromSnapshot(author.encode());
        const published: Uint8Array[] = [];
        let audience = false;
        author.getInternalDoc().on('updateV2', (update: Uint8Array) => {
            if (audience) published.push(update);
        });

        author.applyLocalEdit(0, 'x', 'x alone', 'local');
        audience = true;
        author.applyLocalEdit(0, 'x alone', 'x alone together', 'local');

        for (const update of published) newcomer.applyRemoteUpdate(update);
        expect(newcomer.getCode(0)).toBe('x');

        newcomer.applyRemoteUpdate(base64ToBytes(author.encode()));
        expect(newcomer.getCode(0)).toBe('x alone together');
    });
});

describe('YjsFirestoreProvider — failed publishes', () => {
    test('a failing publish backs off instead of retrying on every tick', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.mocked(addDoc).mockRejectedValue(
            new FirebaseError('unavailable', 'down'),
        );
        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-outage',
            crdt,
            'writer-A',
        );
        provider.setAudience(true);

        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        // Ten minutes of outage. At the old fixed 200ms that was 3,000
        // attempts; backed off it is the handful before the ceiling and then
        // at most one per half-ceiling.
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
        const attempts = vi.mocked(addDoc).mock.calls.length;
        expect(attempts).toBeGreaterThan(5);
        expect(attempts).toBeLessThanOrEqual(
            10 + (10 * 60 * 1000) / (MaxPublishRetryMs / 2),
        );

        // The edit is still waiting, and goes once the backend is back.
        vi.mocked(addDoc).mockImplementation(async () =>
            doc(fakeDb, 'projects', 'recovered'),
        );
        await vi.advanceTimersByTimeAsync(MaxPublishRetryMs);
        expect(vi.mocked(addDoc).mock.calls.length).toBe(attempts + 1);

        await provider.stop();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    test('an update refused as invalid is dropped, not retried', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.mocked(addDoc).mockRejectedValueOnce(
            new FirebaseError('invalid-argument', 'too large'),
        );
        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-invalid',
            crdt,
            'writer-A',
        );
        provider.setAudience(true);

        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        await vi.advanceTimersByTimeAsync(MaxPublishRetryMs * 4);
        expect(addDoc).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);

        // A later edit still publishes: only that one document was refused.
        vi.mocked(addDoc).mockImplementation(async () =>
            doc(fakeDb, 'projects', 'later'),
        );
        crdt.applyLocalEdit(0, 'xa', 'xab', 'local');
        await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
        expect(addDoc).toHaveBeenCalledTimes(2);

        await provider.stop();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
});

describe('YjsFirestoreProvider — the last editor out', () => {
    test('deletes the update documents it published', async () => {
        vi.useFakeTimers();
        let next = 0;
        vi.mocked(addDoc).mockImplementation(async () =>
            doc(fakeDb, 'projects', `update-${next++}`),
        );
        const crdt = ProjectCRDT.fromSources(['x']);
        const provider = new YjsFirestoreProvider(
            fakeDb,
            'project-leaving',
            crdt,
            'writer-A',
        );
        expect(provider.hasSeen()).toBe(false);
        provider.setAudience(true);
        crdt.applyLocalEdit(0, 'x', 'xa', 'local');
        await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
        crdt.applyLocalEdit(0, 'xa', 'xab', 'local');
        await provider.stop();
        expect(provider.hasSeen()).toBe(true);

        await provider.deleteSeen();
        expect(batch.delete).toHaveBeenCalledTimes(2);
        expect(batch.commit).toHaveBeenCalledTimes(1);
        expect(provider.hasSeen()).toBe(false);
        vi.useRealTimers();
    });
});
