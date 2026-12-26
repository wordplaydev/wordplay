import { DB, Locales } from '#db/Database.ts';
import DefaultLocale from '#locale/DefaultLocale.ts';
import Source from '#nodes/Source.ts';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import Project from '#db/projects/Project.ts';
import {
    PersistenceType,
    ProjectHistory,
} from '#db/projects/ProjectHistory.svelte.ts';
import { Projects } from '#db/projects/Projects.ts';

/**
 * How the projects database applies {@link reconcileSources} when another copy
 * of a tracked project arrives. The table test covers the rule; these cover
 * that `track` hands it the right facts and does what it says, with the real
 * database and real projects. Each was a way to lose code.
 */

let next = 0;
/** A project the cloud holds, saved at the current (fake) time. */
function cloudProject(code: string): Project {
    return Project.make(
        `reconcile-${next++}`,
        'name',
        new Source('main', code),
        [],
        DefaultLocale,
    )
        .asPersisted()
        .withNewTime();
}

/** The same project with different code, as of `minutes` later. */
function laterVersion(project: Project, code: string, minutes: number) {
    vi.setSystemTime(Date.now() + minutes * 60_000);
    const main = project.getMain();
    return project.withSource(main, main.withCode(code)).withNewTime();
}

function codeOf(id: string) {
    return Projects.getHistory(id)?.getCurrent().getMain().code.toString();
}

/** A row read from this device at page load whose save was never confirmed. */
const UnconfirmedRow = { initial: true, dirty: true };

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
});
afterEach(() => {
    // Drop the save timers these tests arm; nothing here has a cloud to reach.
    vi.clearAllTimers();
    vi.useRealTimers();
});

describe('a copy arriving for a tracked project', () => {
    test('an unconfirmed edit read after the cloud’s copy is kept and sent', () => {
        // The reload race: the cloud snapshot was tracked before this device's
        // storage had been read.
        const cloud = cloudProject('1');
        const edited = laterVersion(cloud, '1 + 1', 1);
        Projects.track(cloud, true, PersistenceType.Online, true);
        Projects.track(
            edited,
            true,
            PersistenceType.Online,
            false,
            false,
            UnconfirmedRow,
        );

        expect(codeOf(cloud.getID())).toBe('1 + 1');
        expect(Projects.getHistory(cloud.getID())?.isUnsaved()).toBe(true);
    });

    test('an unconfirmed edit is not replaced by a later cloud copy, which is kept as a checkpoint', () => {
        // Another device opened the project, which is enough to give its copy
        // a later timestamp than the edit made here offline.
        const base = cloudProject('1');
        const edited = laterVersion(base, '1 + 1', 1);
        const elsewhere = laterVersion(base, '2', 5);
        Projects.track(
            edited,
            true,
            PersistenceType.Online,
            false,
            false,
            UnconfirmedRow,
        );
        Projects.track(elsewhere, true, PersistenceType.Online, true);

        const history = Projects.getHistory(base.getID());
        expect(codeOf(base.getID())).toBe('1 + 1');
        expect(history?.isUnsaved()).toBe(true);
        // What it sends has to read as later than the copy it kept out.
        expect(history?.getCurrent().getTimestamp()).toBeGreaterThan(
            elsewhere.getTimestamp(),
        );
        expect(
            history
                ?.getCurrent()
                .getCheckpoints()
                .some((checkpoint) => checkpoint.sources[0]?.code === '2'),
        ).toBe(true);
    });

    test('code typed here is not replaced by a later cloud copy', async () => {
        const base = cloudProject('1');
        Projects.track(base, true, PersistenceType.Online, true);
        const typed = laterVersion(base, '1 + 1', 1);
        await Projects.edit(typed, true, false);
        Projects.track(
            laterVersion(base, '2', 5),
            true,
            PersistenceType.Online,
            true,
        );

        expect(codeOf(base.getID())).toBe('1 + 1');
    });

    test('a saved copy takes a later cloud copy and owes the cloud nothing', () => {
        // It used to be marked unsaved, so every device that could edit a
        // project rewrote the whole document after anyone else saved it.
        const base = cloudProject('1');
        Projects.track(base, true, PersistenceType.Online, true);
        Projects.track(
            laterVersion(base, '2', 5),
            true,
            PersistenceType.Online,
            true,
        );

        expect(codeOf(base.getID())).toBe('2');
        expect(Projects.getHistory(base.getID())?.isUnsaved()).toBe(false);
    });

    test('a saved copy takes the later version another tab wrote to this device', () => {
        // It used to keep its own code under the other tab's timestamp, and
        // then save that.
        const base = cloudProject('1');
        Projects.track(base, true, PersistenceType.Online, true);
        Projects.track(
            laterVersion(base, '2', 5),
            true,
            PersistenceType.Online,
            false,
            false,
            { initial: false, dirty: true },
        );

        expect(codeOf(base.getID())).toBe('2');
        expect(Projects.getHistory(base.getID())?.isUnsaved()).toBe(false);
    });

    test('an older cloud copy changes nothing', () => {
        const base = cloudProject('1');
        const newer = laterVersion(base, '2', 5);
        Projects.track(newer, true, PersistenceType.Online, true);
        Projects.track(base, true, PersistenceType.Online, true);

        expect(codeOf(base.getID())).toBe('2');
    });
});

describe('undo', () => {
    test('an undo that an edit overtakes leaves the edit in place', async () => {
        // Undo reads the earlier version asynchronously. It used to step back
        // first, so an edit made meanwhile was buried under the undone version.
        vi.useRealTimers();
        const first = cloudProject('1');
        const main = first.getMain();
        const second = first.withSource(main, main.withCode('2'));
        const typed = first.withSource(main, main.withCode('3'));
        const history = new ProjectHistory(
            first,
            PersistenceType.None,
            true,
            Locales,
        );
        history.edit(second, true);

        const undo = history.undoRedo(-1);
        history.edit(typed, true);

        expect(await undo).toBeUndefined();
        expect(history.getCurrent().getMain().code.toString()).toBe('3');
    });
});

describe('starting', () => {
    test('start() returns once this device’s projects have been read', async () => {
        // It never did: the promise it waits on could not resolve, so nothing
        // that waited for projects — the save on tab close among them — ran.
        vi.useRealTimers();
        const outcome = await Promise.race([
            Projects.start().then(() => 'started'),
            new Promise((resolve) => setTimeout(() => resolve('hung'), 2000)),
        ]);
        expect(outcome).toBe('started');
    });
});

describe('a project this account only reads', () => {
    // A curator's device used to keep an editable copy of every project in
    // their galleries. Those copies outlive the change that made curators
    // readers, and one left in place is offered to every save.
    test('an editable copy left on the device is dropped when the cloud says it is someone else’s', () => {
        vi.spyOn(DB, 'getUserID').mockReturnValue('teacher');
        const theirs = cloudProject('1').withOwner('student');
        Projects.track(theirs, true, PersistenceType.Online, true, false, {
            initial: true,
            dirty: false,
        });
        expect(Projects.getHistory(theirs.getID())).toBeDefined();

        const saved = laterVersion(theirs, '2', 1);
        Projects.track(saved, false, PersistenceType.Online, true);

        expect(Projects.getHistory(theirs.getID())).toBeUndefined();
        expect(
            Projects.readonlyProjects
                .get(theirs.getID())
                ?.getMain()
                .code.toString(),
        ).toBe('2');
        vi.restoreAllMocks();
    });

    test('a copy holding code typed here and never confirmed is kept', () => {
        vi.spyOn(DB, 'getUserID').mockReturnValue('teacher');
        const theirs = cloudProject('1').withOwner('student');
        Projects.track(
            laterVersion(theirs, '1 + 1', 1),
            true,
            PersistenceType.Online,
            false,
            false,
            UnconfirmedRow,
        );
        Projects.track(theirs, false, PersistenceType.Online, true);

        expect(codeOf(theirs.getID())).toBe('1 + 1');
        vi.restoreAllMocks();
    });

    test('a contributor’s own history is never dropped', () => {
        vi.spyOn(DB, 'getUserID').mockReturnValue('student');
        const mine = cloudProject('1').withOwner('student');
        Projects.track(mine, true, PersistenceType.Online, true);
        Projects.track(mine, false, PersistenceType.Online, true);

        expect(Projects.getHistory(mine.getID())).toBeDefined();
        vi.restoreAllMocks();
    });
});

describe('a removal from a gallery', () => {
    test('is taken though the copy that says so is no later than ours', () => {
        // Removed by a curator on an earlier release, which stamped nothing
        // and left the timestamp alone. The merge was computed and dropped,
        // so the next save put the gallery back, which the rules refuse.
        const shared = cloudProject('1').withGallery('class');
        Projects.track(shared, true, PersistenceType.Online, true);
        Projects.track(
            shared.withGallery(null),
            true,
            PersistenceType.Online,
            true,
        );

        const history = Projects.getHistory(shared.getID());
        expect(history?.getCurrent().getGallery()).toBeNull();
        // It is what the cloud holds, so there is nothing to send back.
        expect(history?.isUnsaved()).toBe(false);
    });

    test('with a stamp is taken while this device holds later typing', async () => {
        const base = cloudProject('1');
        const shared = base
            .withGallery('class')
            .bumpStampsFrom(base, 'student');
        Projects.track(shared, true, PersistenceType.Online, true);
        const removed = shared
            .withGallery(null)
            .bumpStampsFrom(shared, 'teacher')
            .withNewTime();
        await Projects.edit(laterVersion(shared, '1 + 1', 1), true, false);
        Projects.track(removed, true, PersistenceType.Online, true);

        const history = Projects.getHistory(shared.getID());
        expect(history?.getCurrent().getGallery()).toBeNull();
        expect(codeOf(shared.getID())).toBe('1 + 1');
        expect(history?.isUnsaved()).toBe(true);
    });

    test('is not read into a row this device kept from before the share', () => {
        const base = cloudProject('1');
        Projects.track(
            base.withGallery('class'),
            true,
            PersistenceType.Online,
            true,
        );
        Projects.track(base, true, PersistenceType.Online, false, false);

        expect(
            Projects.getHistory(base.getID())?.getCurrent().getGallery(),
        ).toBe('class');
    });
});

describe('rows read from this device', () => {
    test('only the rows that changed since the last read are parsed', async () => {
        // The device cache hands over every row whenever any one is written.
        const parse = vi.spyOn(Projects, 'deserializeAll');
        const rows = [cloudProject('1'), cloudProject('2')].map((project) =>
            project.serialize(),
        );
        await Projects.trackLocal(rows, true);
        expect(parse.mock.lastCall?.[0]).toHaveLength(2);

        await Projects.trackLocal(rows);
        expect(parse.mock.lastCall?.[0]).toHaveLength(0);

        const [first, second] = rows;
        const renamed = { ...second!, name: 'another name' };
        await Projects.trackLocal([first!, renamed]);
        expect(parse.mock.lastCall?.[0]).toEqual([renamed]);
        vi.restoreAllMocks();
    });
});
