import { afterEach, expect, test, vi } from 'vitest';

// Stub the Firestore module: no real Firestore in unit tests. setDoc is the
// publish path under test; onSnapshot is a no-op subscription.
type Change = {
    type: 'added' | 'modified' | 'removed';
    doc: { id: string; data: () => unknown };
};
const { setDocMock, listeners } = vi.hoisted(() => {
    // The tracker's snapshot callbacks, so a test can deliver peers.
    const listeners: ((snapshot: { docChanges: () => Change[] }) => void)[] =
        [];
    return {
        setDocMock: vi.fn<() => Promise<void>>(async () => undefined),
        listeners,
    };
});
vi.mock('firebase/firestore', () => ({
    // Handed back through the real declaration, so the stand-in below is a
    // `Firestore` without a cast; nothing ever dereferences it.
    getFirestore: vi.fn(() => ({ type: 'firestore' })),
    collection: vi.fn(() => ({ id: 'mock-collection' })),
    doc: vi.fn(() => ({ id: 'mock-doc' })),
    onSnapshot: vi.fn(
        (
            _: unknown,
            next: (snapshot: { docChanges: () => Change[] }) => void,
        ) => {
            listeners.push(next);
            return () => undefined;
        },
    ),
    setDoc: setDocMock,
    deleteDoc: vi.fn(async () => undefined),
    Timestamp: { fromMillis: (ms: number) => ({ ms }) },
}));

// The tracker only needs the cap constant; the real Project module drags in
// the whole node graph.
vi.mock('#db/projects/Project.ts', () => ({ MAX_CONCURRENT_EDITORS: 4 }));

import {
    PRESENCE_HEARTBEAT_MS,
    PRESENCE_STALE_MS,
} from '#db/projects/ProjectPresence.ts';
import { FirebaseError } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { PresenceTracker, PUBLISH_THROTTLE_MS } from './PresenceTracker.svelte';

const fakeDb = getFirestore();

/** Deliver a peer's presence record to the newest tracker, or its removal. */
function deliver(id: string, type: Change['type'] = 'added') {
    listeners[listeners.length - 1]?.({
        docChanges: () => [
            {
                type,
                doc: {
                    id,
                    data: () => ({
                        clientID: id,
                        userID: 'user-2',
                        sourceIndex: 0,
                        caret: null,
                        color: 'red',
                        lastSeen: Date.now(),
                    }),
                },
            },
        ],
    });
}

afterEach(() => {
    vi.unstubAllGlobals();
    listeners.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    setDocMock.mockReset();
    setDocMock.mockImplementation(async () => undefined);
});

test('a permission-denied publish latches: no heartbeat retries, no caret publishes', async () => {
    // The teacher-scale bug: a curator whose presence writes the rules denied
    // retried the denied setDoc every heartbeat for as long as the project
    // stayed open. A denial is terminal for the session, so one attempt is
    // the correct total.
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setDocMock.mockRejectedValue(
        new FirebaseError('permission-denied', 'denied'),
    );

    const tracker = new PresenceTracker(
        fakeDb,
        'project-1',
        'client-1',
        () => 'user-1',
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(setDocMock).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);

    // Heartbeats stop retrying...
    await vi.advanceTimersByTimeAsync(PRESENCE_HEARTBEAT_MS * 5);
    expect(setDocMock).toHaveBeenCalledTimes(1);

    // ...and caret updates no longer schedule publishes either.
    tracker.updateCaret(0, null);
    await vi.advanceTimersByTimeAsync(PRESENCE_HEARTBEAT_MS);
    expect(setDocMock).toHaveBeenCalledTimes(1);

    await tracker.stop();
});

test('a transient error does not latch: the first publish is retried soon', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setDocMock
        .mockRejectedValueOnce(new FirebaseError('unavailable', 'down'))
        .mockImplementation(async () => undefined);

    const tracker = new PresenceTracker(
        fakeDb,
        'project-2',
        'client-1',
        () => 'user-1',
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(setDocMock).toHaveBeenCalledTimes(1);

    // The first publish is retried within a second, not a heartbeat later...
    await vi.advanceTimersByTimeAsync(1_000);
    expect(setDocMock).toHaveBeenCalledTimes(2);
    // ...and once it lands, only the heartbeat writes.
    await vi.advanceTimersByTimeAsync(PRESENCE_HEARTBEAT_MS - 1_000);
    expect(setDocMock).toHaveBeenCalledTimes(3);

    await tracker.stop();
});

test('a caret is published only while someone is there to see it', async () => {
    vi.useFakeTimers();
    const tracker = new PresenceTracker(
        fakeDb,
        'project-3',
        'client-1',
        () => 'user-1',
    );
    const audience: boolean[] = [];
    tracker.onAudienceChange = (present) => audience.push(present);
    await vi.advanceTimersByTimeAsync(0);
    expect(setDocMock).toHaveBeenCalledTimes(1);

    // Alone: a second of caret movement writes nothing.
    for (let move = 0; move < 10; move++) {
        tracker.updateCaret(0, null);
        await vi.advanceTimersByTimeAsync(100);
    }
    expect(setDocMock).toHaveBeenCalledTimes(1);
    expect(audience).toEqual([]);

    // Someone arrives: they are shown where this caret is, once.
    deliver('client-2');
    await vi.advanceTimersByTimeAsync(0);
    expect(audience).toEqual([true]);
    expect(setDocMock).toHaveBeenCalledTimes(2);

    // With company, a second of movement is two writes, not seven.
    for (let move = 0; move < 10; move++) {
        tracker.updateCaret(0, null);
        await vi.advanceTimersByTimeAsync(PUBLISH_THROTTLE_MS / 5);
    }
    expect(setDocMock).toHaveBeenCalledTimes(4);

    // They leave: silence again.
    deliver('client-2', 'removed');
    expect(audience).toEqual([true, false]);
    tracker.updateCaret(0, null);
    await vi.advanceTimersByTimeAsync(PUBLISH_THROTTLE_MS * 2);
    expect(setDocMock).toHaveBeenCalledTimes(4);

    await tracker.stop();
});

test('a hidden tab does not heartbeat, and says so when it comes back', async () => {
    vi.useFakeTimers();
    let visibility = 'visible';
    let onVisibility: (() => void) | undefined;
    vi.stubGlobal('document', {
        get visibilityState() {
            return visibility;
        },
        addEventListener: (_: string, listener: () => void) => {
            onVisibility = listener;
        },
        removeEventListener: () => undefined,
    });
    const tracker = new PresenceTracker(
        fakeDb,
        'project-4',
        'client-1',
        () => 'user-1',
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(PRESENCE_HEARTBEAT_MS);
    expect(setDocMock).toHaveBeenCalledTimes(2);

    visibility = 'hidden';
    await vi.advanceTimersByTimeAsync(PRESENCE_STALE_MS * 4);
    expect(setDocMock).toHaveBeenCalledTimes(2);

    visibility = 'visible';
    onVisibility?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(setDocMock).toHaveBeenCalledTimes(3);

    await tracker.stop();
});

test('a tab hidden long enough to be forgotten waits for a slot like anyone else', async () => {
    vi.useFakeTimers();
    let visibility = 'visible';
    let onVisibility: (() => void) | undefined;
    vi.stubGlobal('document', {
        get visibilityState() {
            return visibility;
        },
        addEventListener: (_: string, listener: () => void) => {
            onVisibility = listener;
        },
        removeEventListener: () => undefined,
    });
    const tracker = new PresenceTracker(
        fakeDb,
        'project-5',
        'client-1',
        () => 'user-1',
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.isAtCap).toBe(false);

    // While it is away, four others take every slot.
    visibility = 'hidden';
    await vi.advanceTimersByTimeAsync(PRESENCE_STALE_MS + 1_000);
    vi.setSystemTime(Date.now());
    for (const id of ['a', 'b', 'c', 'd']) deliver(id);
    const before = setDocMock.mock.calls.length;

    visibility = 'visible';
    onVisibility?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.isAtCap).toBe(true);
    expect(setDocMock).toHaveBeenCalledTimes(before);

    await tracker.stop();
});

test('an editor whose sign-in settles late still appears within seconds', async () => {
    vi.useFakeTimers();
    let user: string | null = null;
    const tracker = new PresenceTracker(
        fakeDb,
        'project-6',
        'client-1',
        () => user,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(setDocMock).not.toHaveBeenCalled();

    user = 'user-1';
    await vi.advanceTimersByTimeAsync(1_000);
    expect(setDocMock).toHaveBeenCalledTimes(1);

    await tracker.stop();
});

test('someone who only reads a project stops trying to appear', async () => {
    vi.useFakeTimers();
    const getUser = vi.fn(() => null);
    const tracker = new PresenceTracker(
        fakeDb,
        'project-7',
        'client-1',
        getUser,
    );
    await vi.advanceTimersByTimeAsync(31_000);
    const asked = getUser.mock.calls.length;
    // Five quick retries, then only the heartbeat asks.
    await vi.advanceTimersByTimeAsync(PRESENCE_HEARTBEAT_MS * 2);
    expect(getUser.mock.calls.length - asked).toBeLessThanOrEqual(2);
    expect(setDocMock).not.toHaveBeenCalled();

    await tracker.stop();
});
