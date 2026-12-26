import { readFileSync } from 'fs';
import { globSync } from 'glob';
import { FirebaseError } from 'firebase/app';
import { get } from 'svelte/store';
import { includesString, keysOf } from '#util/nullable.ts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import DefaultLocale from '../locale/DefaultLocale';
import {
    DB,
    Domain,
    SaveStatus,
    SyncDomains,
    appBanner,
    authAttempted,
    authIdentityChanged,
    disconnected,
    firebaseEverConnected,
    firebaseFailed,
    firebaseReachable,
    onlineStatus,
    status,
    syncState,
} from './Database';

const noopMessage = () => '';

/** How long a disconnection must persist before it's reported. Mirrors
 *  Database.DISCONNECT_CONFIRM_MS, which is private. */
const CONFIRM_MS = 30_000;

/** Resolve whatever the banner store currently holds to its English text, so
 *  cases can assert *which* message showed without reaching into accessors. */
function bannerText(): string | undefined {
    const message = get(appBanner);
    return message === undefined ? undefined : message(DefaultLocale);
}

// Reset stores to a known-good baseline before each case. The singleton DB
// persists across tests in this file, and JSDOM's `navigator.onLine` may be
// `false` at module init. Default each test to "auth has attempted" so the
// banner gate is open; tests that exercise the pre-auth phase reset it.
// markFirebaseReachable() clears the DB's own per-episode banner latch, which
// no store reset can reach.
beforeEach(() => {
    onlineStatus.set(true);
    DB.markFirebaseReachable();
    firebaseEverConnected.set(false);
    appBanner.set(undefined);
    authAttempted.set(true);
});

// The confirmation tests drive fake timers; restore real ones after each test
// so the rest of the suite is unaffected.
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

test('setStatus updates the save-status store and is decoupled from connection state', () => {
    // setStatus must NOT touch connection state — uploadSettings fires Saved
    // even when no Firestore write happened, which would falsely open the
    // banner gate.
    DB.setStatus(SaveStatus.Saved, undefined);
    expect(get(status).status).toBe(SaveStatus.Saved);
    expect(get(firebaseReachable)).toBe(true);
    expect(get(firebaseEverConnected)).toBe(false);

    DB.setStatus(SaveStatus.Error, noopMessage);
    expect(get(status).status).toBe(SaveStatus.Error);
    expect(get(firebaseReachable)).toBe(true);
    expect(get(firebaseEverConnected)).toBe(false);
});

test('a speculative disconnect is not reported until it survives the window', () => {
    vi.useFakeTimers();
    DB.markFirebaseReachable();
    expect(get(firebaseReachable)).toBe(true);
    expect(get(firebaseEverConnected)).toBe(true);
    expect(get(disconnected)).toBe(false);

    // Firestore falling back to cache is a momentary signal, not a report.
    DB.markFirebaseDisconnected();
    expect(get(firebaseReachable)).toBe(false);
    expect(get(disconnected)).toBe(false);

    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(disconnected)).toBe(true);

    DB.markFirebaseReachable();
    expect(get(disconnected)).toBe(false);
});

test('a speculative disconnect that recovers within the window is never reported', () => {
    // The reported bug: a warmed-up tab serves one cached snapshot while its
    // stream reconnects, then reconnects. The user must see nothing at all.
    vi.useFakeTimers();
    DB.markFirebaseReachable();

    DB.markFirebaseDisconnected();
    vi.advanceTimersByTime(CONFIRM_MS / 3);
    DB.markFirebaseReachable();

    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(disconnected)).toBe(false);
    expect(get(firebaseFailed)).toBe(false);
    expect(bannerText()).toBeUndefined();
});

test('initial connecting phase: explicit disconnect before first success is never reported', () => {
    // Simulates accountExists.catch firing before any successful op. Without a
    // prior success we can't tell "connecting" from "down", so the window
    // never even starts.
    vi.useFakeTimers();
    DB.markFirebaseDisconnected();
    expect(get(firebaseReachable)).toBe(false);
    expect(get(firebaseEverConnected)).toBe(false);
    expect(get(disconnected)).toBe(false);

    vi.advanceTimersByTime(CONFIRM_MS * 2);
    expect(get(disconnected)).toBe(false);
});

test('disconnected reflects onlineStatus regardless of connecting phase', () => {
    // navigator.onLine === false is definitive and instantly reversible, so it
    // needs no confirmation window — report it immediately, even before any
    // Firebase op has run.
    expect(get(firebaseEverConnected)).toBe(false);
    onlineStatus.set(false);
    expect(get(disconnected)).toBe(true);

    onlineStatus.set(true);
    expect(get(disconnected)).toBe(false);
});

test('disconnected is true if either signal goes down (after first connect)', () => {
    vi.useFakeTimers();
    DB.markFirebaseReachable();

    DB.markFirebaseDisconnected();
    vi.advanceTimersByTime(CONFIRM_MS);
    onlineStatus.set(false);
    expect(get(disconnected)).toBe(true);

    // Coming back online doesn't clear a confirmed Firebase failure.
    onlineStatus.set(true);
    expect(get(disconnected)).toBe(true);

    DB.markFirebaseReachable();
    expect(get(disconnected)).toBe(false);
});

test('firebaseEverConnected is sticky — markFirebaseDisconnected does not clear it', () => {
    DB.markFirebaseReachable();
    DB.markFirebaseDisconnected();
    expect(get(firebaseEverConnected)).toBe(true);
});

test('resetSync returns every domain to initializing with a zero count', () => {
    DB.markSynced(Domain.Projects, 7);
    DB.markSyncFailed(Domain.Chats);
    DB.resetSync();
    const state = get(syncState);
    for (const domain of SyncDomains) {
        expect(state[domain].status).toBe('initializing');
        expect(state[domain].count).toBe(0);
    }
});

test('mark* transition only the targeted domain through the sync lifecycle', () => {
    DB.resetSync();

    DB.markSyncing(Domain.Projects);
    expect(get(syncState).projects.status).toBe('syncing');
    // Other domains are untouched.
    expect(get(syncState).galleries.status).toBe('initializing');

    DB.markSynced(Domain.Projects, 12);
    expect(get(syncState).projects.status).toBe('updated');
    expect(get(syncState).projects.count).toBe(12);

    DB.markSyncFailed(Domain.Galleries);
    expect(get(syncState).galleries.status).toBe('failed');
    // The earlier domain's terminal state is preserved.
    expect(get(syncState).projects.status).toBe('updated');
    expect(get(syncState).projects.count).toBe(12);
});

test('a transient failure that recovers within the window never shows the banner', () => {
    // Mirrors a cold-start handshake error the SDK retries and recovers from:
    // markFirebaseFailed should not flash the banner if a success lands first.
    vi.useFakeTimers();

    DB.markFirebaseFailed();
    expect(get(disconnected)).toBe(false);
    expect(get(firebaseFailed)).toBe(false);

    // Recover before the confirmation window elapses.
    vi.advanceTimersByTime(CONFIRM_MS / 3);
    DB.markFirebaseReachable();

    // Past the original deadline, the cancelled timer must not fire.
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(firebaseFailed)).toBe(false);
    expect(get(disconnected)).toBe(false);
    expect(bannerText()).toBeUndefined();
});

test('a failure that persists past the window shows the banner', () => {
    vi.useFakeTimers();

    DB.markFirebaseFailed();
    expect(get(disconnected)).toBe(false);
    expect(bannerText()).toBeUndefined();

    // No recovering success — the failure surfaces after the window.
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(firebaseFailed)).toBe(true);
    expect(get(disconnected)).toBe(true);
    expect(bannerText()).toBe(DefaultLocale.ui.connection.unreachable);
});

test('the banner says "offline" instead when the browser reports offline', () => {
    vi.useFakeTimers();
    onlineStatus.set(false);

    DB.markFirebaseFailed();
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(bannerText()).toBe(DefaultLocale.ui.connection.offline);
});

test('repeated failures do not reset the confirmation window', () => {
    vi.useFakeTimers();

    DB.markFirebaseFailed();
    // A second failure partway through must keep the original deadline, not
    // restart it — otherwise a stream of listener errors could defer forever.
    vi.advanceTimersByTime(CONFIRM_MS - 1_000);
    DB.markFirebaseFailed();
    expect(get(firebaseFailed)).toBe(false);

    vi.advanceTimersByTime(1_000);
    expect(get(firebaseFailed)).toBe(true);
});

test('one outage raises the banner once; a later outage raises it again', () => {
    vi.useFakeTimers();

    DB.markFirebaseFailed();
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(bannerText()).toBe(DefaultLocale.ui.connection.unreachable);

    // Every failing read during the same outage calls markFirebaseFailed. If
    // each re-raised the banner it would reset the auto-dismiss timer forever,
    // so the latch must hold it to one showing.
    appBanner.set(undefined);
    DB.markFirebaseFailed();
    vi.advanceTimersByTime(CONFIRM_MS * 2);
    expect(bannerText()).toBeUndefined();

    // Recovery re-arms it, so a second outage is reported.
    DB.markFirebaseReachable();
    DB.markFirebaseFailed();
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(bannerText()).toBe(DefaultLocale.ui.connection.unreachable);
});

test('recovery takes down the connection banner it put up', () => {
    vi.useFakeTimers();

    DB.markFirebaseFailed();
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(bannerText()).toBe(DefaultLocale.ui.connection.unreachable);

    DB.markFirebaseReachable();
    expect(bannerText()).toBeUndefined();
});

test('recovery leaves a newer, unrelated banner alone', () => {
    vi.useFakeTimers();

    DB.markFirebaseFailed();
    vi.advanceTimersByTime(CONFIRM_MS);

    // Something else reported after the connection banner went up; recovery
    // must not steal its slot.
    DB.reportBanner((l) => l.ui.banner.storageNearFull);
    DB.markFirebaseReachable();
    expect(bannerText()).toBe(DefaultLocale.ui.banner.storageNearFull);
});

test('a confirmation window that elapses while hidden reports nothing yet', () => {
    // A hidden tab hasn't had a chance to reconnect and has nobody watching, so
    // the window restarts rather than reporting.
    // This suite runs in the node environment, so stand up just the piece of
    // `document` the guard reads.
    vi.useFakeTimers();
    const page = { visibilityState: 'hidden' };
    vi.stubGlobal('document', page);

    DB.markFirebaseFailed();
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(firebaseFailed)).toBe(false);
    expect(bannerText()).toBeUndefined();

    // Once visible again, the restarted window can report.
    page.visibilityState = 'visible';
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(firebaseFailed)).toBe(true);

    vi.unstubAllGlobals();
});

test('a window the browser deferred while the tab was frozen reports nothing yet', () => {
    // A frozen tab suspends its timers AND its requests, then drains every
    // overdue timer on resume. That window never actually ran, so charging it
    // to the connection is exactly the false alarm this guards against.
    vi.useFakeTimers();

    DB.markFirebaseFailed();
    vi.setSystemTime(Date.now() + CONFIRM_MS * 10);
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(firebaseFailed)).toBe(false);
    expect(bannerText()).toBeUndefined();

    // The fresh window runs normally and reports.
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(firebaseFailed)).toBe(true);
});

test('reportLoadFailure never banners; a connectivity one reports only if it persists', () => {
    vi.useFakeTimers();
    // The failure is logged, not shown; keep it out of the test output.
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // A denied background read has no antecedent in an app-wide strip, and the
    // page that asked can't take the message with it when the user navigates —
    // so it showed up as an unexplained error over pages that had loaded fine.
    DB.reportLoadFailure(new FirebaseError('permission-denied', 'not allowed'));
    expect(bannerText()).toBeUndefined();
    // A denial is also no evidence about the connection.
    expect(get(firebaseFailed)).toBe(false);

    // A connectivity failure still waits out the window, then reports.
    DB.reportLoadFailure(new Error('read-timeout'));
    expect(bannerText()).toBeUndefined();
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(bannerText()).toBe(DefaultLocale.ui.connection.unreachable);
});

test('a read whose timeout fires after a suspension does not report a failure', async () => {
    // The race rejects the instant a frozen tab wakes, having never given the
    // request a chance — that isn't evidence the database is unreachable.
    const started = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(started + 60_000);

    await expect(
        DB.read(Promise.reject(new Error('read-timeout'))),
    ).rejects.toThrow('read-timeout');

    expect(get(firebaseFailed)).toBe(false);
    expect(bannerText()).toBeUndefined();
});

test('a permission-denied listener error fails the domain but never the connection', () => {
    // The teacher-scale bug: one denied chunk listener alternating with
    // healthy ones (which mark reachable) made the connection banner and
    // save status flap. A denial is the server answering, not an outage.
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    DB.markFirebaseReachable();
    DB.resetSync();

    DB.reportListenerError(
        Domain.Projects,
        new FirebaseError('permission-denied', 'not allowed'),
        noopMessage,
    );
    expect(get(syncState).projects.status).toBe('failed');
    expect(get(status).status).toBe(SaveStatus.Error);
    expect(get(firebaseReachable)).toBe(true);
    // Even after the confirmation window: no disconnection, no banner.
    vi.advanceTimersByTime(CONFIRM_MS * 2);
    expect(get(disconnected)).toBe(false);
    expect(get(firebaseFailed)).toBe(false);
    expect(bannerText()).toBeUndefined();
});

test('a connectivity listener error fails the domain and reports after the window', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    DB.markFirebaseReachable();
    DB.resetSync();
    DB.setStatus(SaveStatus.Saved, undefined);

    DB.reportListenerError(
        Domain.Projects,
        new FirebaseError('unavailable', 'backend unreachable'),
        noopMessage,
    );
    expect(get(syncState).projects.status).toBe('failed');
    // The connectivity path defers to the confirmation window rather than
    // flipping the save status immediately — a dropped listener during a
    // reconnect must not flash "unsaved".
    expect(get(status).status).toBe(SaveStatus.Saved);
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(disconnected)).toBe(true);
    expect(bannerText()).toBe(DefaultLocale.ui.connection.unreachable);
});

test('authIdentityChanged fires on identity changes, not token refreshes', () => {
    // Initial resolution: both a signed-out (null) and signed-in first event
    // must notify from the never-broadcast state.
    expect(authIdentityChanged(undefined, null)).toBe(true);
    expect(authIdentityChanged(undefined, { uid: 'a' })).toBe(true);

    // A token refresh re-delivers the same identity: no notification. This is
    // what kept forced token refreshes (denied writes during the teacher-scale
    // incident) from remounting user-gated UI on every refresh.
    expect(authIdentityChanged('a', { uid: 'a' })).toBe(false);
    expect(authIdentityChanged(null, null)).toBe(false);

    // Sign-out, sign-in, and account switches all notify.
    expect(authIdentityChanged('a', null)).toBe(true);
    expect(authIdentityChanged(null, { uid: 'a' })).toBe(true);
    expect(authIdentityChanged('a', { uid: 'b' })).toBe(true);
});

test('banner is fully suppressed before authAttempted, even when offline', () => {
    // Mirrors the page-reload flash: navigator.onLine can briefly report false
    // during reload, but Firebase Auth hasn't resolved yet. Suppress entirely.
    vi.useFakeTimers();
    authAttempted.set(false);
    onlineStatus.set(false);
    expect(get(disconnected)).toBe(false);

    DB.markFirebaseReachable();
    DB.markFirebaseDisconnected();
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(get(disconnected)).toBe(false);

    authAttempted.set(true);
    expect(get(disconnected)).toBe(true);
});

test('every sync domain is reported synced by something', () => {
    // The save-status button spins while ANY domain is `initializing`, so a domain that
    // is declared and never reported leaves the footer spinning forever, on every page,
    // for every signed-in creator. Kits are the case that made this real: they load on
    // demand, so most sessions never construct the database that would report them, and
    // nothing reported that domain at all.
    //
    // Source-level because the reporting is spread across the facades — each marks its
    // own domain — so there is no single runtime path to assert against.
    // Excluding tests: this file names the very call it searches for, so including it
    // would make the search match its own prose and never fail.
    const sources = globSync('src/db/**/*.ts', { ignore: '**/*.test.ts' })
        .map((file) => readFileSync(file, 'utf8'))
        .join('\n')
        .replace(/\s+/g, ' ');
    // Both spellings: most facades pass `Domain.X`, but the gallery one passes the
    // string. Which they use is not a fact worth pinning; that they report is.
    const reported = new Set<string>();
    const domainNames = keysOf(Domain);
    for (const [, name] of sources.matchAll(/markSynced\( ?Domain\.(\w+)/g))
        if (name !== undefined && includesString(domainNames, name))
            reported.add(Domain[name]);
    for (const [, value] of sources.matchAll(/markSynced\( ?'([a-z]+)'/g))
        // The group is mandatory, so a match always carries it.
        if (value !== undefined) reported.add(value);

    expect(SyncDomains.filter((domain) => !reported.has(domain))).toEqual([]);
});

test('signing out closes the kit listener', () => {
    // `syncKits` used to return early when there was no uid, so `stopSync` was
    // unreachable: the previous user's listener kept delivering into the caches
    // `clear()` had just emptied, and errored permission-denied once the token dropped.
    // Every other domain routes through a `syncUser` that handles this; kits is the one
    // that doesn't, because it loads on demand. Source-level for the reason above.
    const body = readFileSync('src/db/Database.ts', 'utf8')
        .split('private syncKits()')[1]
        ?.split('\n    }')[0];
    expect(body).toBeDefined();
    expect(body).toContain('stopSync()');
});

test('a listener ended by an error that may pass is started again, later each time', () => {
    // One ended by a backend out of capacity stayed dead until the account or
    // its galleries changed, with the page showing whatever it last had.
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(1);
    let starts = 0;
    let stops = 0;
    let end: (error: unknown) => boolean = () => false;
    const stop = DB.listen((ended) => {
        starts++;
        end = ended;
        return () => stops++;
    });
    expect(starts).toBe(1);

    const busy = new FirebaseError('resource-exhausted', 'busy');
    expect(end(busy)).toBe(true);
    vi.advanceTimersByTime(14_999);
    expect(starts).toBe(1);
    vi.advanceTimersByTime(1);
    expect(starts).toBe(2);

    // The second wait is twice the first.
    expect(end(busy)).toBe(true);
    vi.advanceTimersByTime(29_999);
    expect(starts).toBe(2);
    vi.advanceTimersByTime(1);
    expect(starts).toBe(3);

    // Stopped for good: nothing waiting starts it, and no later error does.
    expect(end(busy)).toBe(true);
    stop();
    expect(stops).toBe(1);
    vi.advanceTimersByTime(600_000);
    expect(end(busy)).toBe(false);
    expect(starts).toBe(3);
});

test('a listener that was refused is not started again', () => {
    vi.useFakeTimers();
    let starts = 0;
    let end: (error: unknown) => boolean = () => false;
    DB.listen((ended) => {
        starts++;
        end = ended;
        return () => undefined;
    });
    expect(end(new FirebaseError('permission-denied', 'no'))).toBe(false);
    vi.advanceTimersByTime(600_000);
    expect(starts).toBe(1);
});

test('devices whose listeners ended together do not all start again together', () => {
    vi.useFakeTimers();
    const waits = [0, 1].map((roll) => {
        vi.spyOn(Math, 'random').mockReturnValue(roll);
        let starts = 0;
        let end: (error: unknown) => boolean = () => false;
        DB.listen((ended) => {
            starts++;
            end = ended;
            return () => undefined;
        });
        end(new FirebaseError('unavailable', 'out'));
        let waited = 0;
        while (starts < 2 && waited < 60_000) {
            vi.advanceTimersByTime(500);
            waited += 500;
        }
        return waited;
    });
    expect(waits).toEqual([7_500, 15_000]);
});
