import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DB, SaveFailureReason, SaveStatus, status } from '#db/Database.ts';
import { PersistenceType } from '#db/projects/ProjectHistory.svelte.ts';
import Project from '#db/projects/Project.ts';
import { Projects } from '#db/projects/Projects.ts';
import type { SerializedProject } from '#db/projects/ProjectSchemas.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import { get } from 'svelte/store';

/**
 * What happens to an edit made while an earlier save is still waiting on the
 * cloud. A commit against an unreachable backend settles only when its budget
 * runs out, 20 seconds later, and nothing about the device's own copy should
 * wait for that.
 */

const cloud = vi.hoisted(() => {
    const finish: (() => void)[] = [];
    return {
        /** Lets the nth commit through. */
        finish,
        commit: () => new Promise<void>((resolve) => finish.push(resolve)),
    };
});

vi.mock('#db/firebase.ts', async (original) => ({
    ...(await original<typeof import('#db/firebase.ts')>()),
    firestore: {},
}));
vi.mock('firebase/firestore', async (original) => ({
    ...(await original<typeof import('firebase/firestore')>()),
    doc: () => ({}),
    writeBatch: () => ({ set: () => undefined, commit: cloud.commit }),
}));

const Owner = 'me';
let saved: SerializedProject[];

beforeEach(() => {
    vi.useFakeTimers();
    cloud.finish.length = 0;
    saved = [];
    // Only this database: the others would go looking for a real IndexedDB.
    Object.assign(Projects, { IndexedDBSupported: true });
    vi.spyOn(DB, 'getUserID').mockReturnValue(Owner);
    vi.spyOn(DB, 'checkStorageHeadroom').mockResolvedValue(undefined);
    vi.spyOn(DB.localDB, 'saveProjects').mockImplementation(async (rows) => {
        saved.push(...rows);
    });
    vi.spyOn(DB.localDB, 'markDirty').mockResolvedValue(undefined);
    vi.spyOn(DB.localDB, 'markClean').mockResolvedValue(undefined);
});

afterEach(async () => {
    // Let every commit through, so no round is left running for the next test.
    for (let round = 0; round < 3; round++) {
        for (const finish of cloud.finish) finish();
        await vi.advanceTimersByTimeAsync(0);
    }
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

let next = 0;
/** Track a new project, and start the save that stalls on its commit. */
async function stalled(): Promise<Project> {
    const project = Project.make(
        `stalled-${next++}`,
        'before',
        new Source('main', '1'),
        [],
        DefaultLocale,
        Owner,
    );
    Projects.track(project, true, PersistenceType.Online, false);
    void Projects.persist();
    await vi.advanceTimersByTimeAsync(0);
    expect(cloud.finish).toHaveLength(1);
    return project;
}

test('an edit made while a save waits on the cloud reaches this device at once', async () => {
    const project = await stalled();
    void Projects.reviseProject(project.withName('after'));
    // The pause in typing a save waits for, and nothing like a commit's budget.
    await vi.advanceTimersByTimeAsync(1_500);

    expect(saved.at(-1)?.name).toBe('after');
    // Still one commit: the edit is sent by the round that follows.
    expect(cloud.finish).toHaveLength(1);
    cloud.finish[0]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(cloud.finish).toHaveLength(2);
});

test('a page closing while a save waits on the cloud still saves here', async () => {
    const project = await stalled();
    void Projects.reviseProject(project.withName('closing'));
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', new EventTarget());
    const remove = Projects.installSaveOnUnloadListeners();
    window.dispatchEvent(new Event('pagehide'));
    remove();
    // No time passes: a page that is going away gets none.
    expect(saved.at(-1)?.name).toBe('closing');
});

test('a device that is full says so without waiting for the cloud', async () => {
    const project = await stalled();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(DB.localDB, 'saveProjects').mockRejectedValue(
        new DOMException('full', 'QuotaExceededError'),
    );
    void Projects.reviseProject(project.withName('no room'));
    await vi.advanceTimersByTimeAsync(1_500);

    const reported = get(status);
    expect(reported.status).toBe(SaveStatus.Error);
    expect(reported.failures?.map((failure) => failure.reason)).toEqual([
        SaveFailureReason.IndexedDBWriteFailed,
    ]);
});
