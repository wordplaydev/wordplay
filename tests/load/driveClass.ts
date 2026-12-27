/**
 * Drive one class against the test site: a teacher and its students, each a
 * browser context running the real app, for a set number of minutes.
 *
 *   npx tsx tests/load/driveClass.ts <runId> <classIndex> [part] [parts] [minutes]
 *
 * The class must already exist (`setupRun.ts`). A class can be split across
 * `parts` machines: part 0 runs the teacher and its share of students, and the
 * others wait for the teacher's gallery to appear on the class.
 *
 * Every page presents an App Check debug token (`WORDPLAY_LOAD_DEBUG_TOKEN`),
 * since reCAPTCHA scores a headless browser as a bot. The teacher's page runs
 * at a 4x CPU slowdown, standing in for a school Chromebook, and records every
 * main-thread task longer than 50ms.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp, classAccounts, LoadSite, passwordFor } from './environment';
import { LoadRunsCollection, type Account } from './setupClass';

type StudentReport = {
    username: string;
    signInMs: number | undefined;
    signInError: string | undefined;
    projectId: string | undefined;
    bursts: number;
    messages: number;
    pageErrors: string[];
    failure: string | undefined;
};

type TeacherReport = {
    galleryId: string | undefined;
    opens: number[];
    longTasks: { count: number; totalMs: number; maxMs: number };
    pageErrors: string[];
    failure: string | undefined;
};

const [
    runId = '',
    indexText = '0',
    partText = '0',
    partsText = '1',
    minutesText = '30',
] = process.argv.slice(2);
const index = Number(indexText);
const part = Number(partText);
const parts = Number(partsText);
const minutes = Number(minutesText);
const debugToken = process.env.WORDPLAY_LOAD_DEBUG_TOKEN ?? '';

/** Where the teacher's browser goes; a local build with source maps, when profiling. */
const TeacherSite = process.env.WORDPLAY_LOAD_TEACHER_SITE ?? LoadSite;
/** Students sign in and make a project, then do nothing: the comparison for the teacher. */
const quiet = process.env.WORDPLAY_LOAD_QUIET === '1';
/** Record a CPU profile of the teacher's page into the results folder. */
const profile = process.env.WORDPLAY_LOAD_PROFILE === '1';
/** Take heap snapshots of the teacher's page early and at the end, to compare. */
const heap = process.env.WORDPLAY_LOAD_HEAP === '1';

/** Write a heap snapshot of the page behind `cdp` to the results folder. */
async function snapshot(cdp: CDPSession, name: string) {
    const chunks: string[] = [];
    const take = (event: { chunk: string }) => chunks.push(event.chunk);
    cdp.on('HeapProfiler.addHeapSnapshotChunk', take);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    cdp.off('HeapProfiler.addHeapSnapshotChunk', take);
    mkdirSync('tests/load/results', { recursive: true });
    writeFileSync(`tests/load/results/${name}.heapsnapshot`, chunks.join(''));
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const between = (low: number, high: number) =>
    low + Math.random() * (high - low);

/** A context that passes App Check and keeps a log of long tasks. */
async function newPage(browser: Browser): Promise<Page> {
    const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
    });
    await context.addInitScript((token: string) => {
        Reflect.set(self, 'FIREBASE_APPCHECK_DEBUG_TOKEN', token);
        const tasks: number[] = [];
        Reflect.set(self, '__loadLongTasks', tasks);
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) tasks.push(entry.duration);
        }).observe({ type: 'longtask', buffered: true });
    }, debugToken);
    return context.newPage();
}

/** Take the long tasks this document has logged, before it is navigated away. */
async function harvest(page: Page, into: number[]) {
    const tasks: unknown = await page
        .evaluate(() => Reflect.get(self, '__loadLongTasks'))
        .catch(() => []);
    if (Array.isArray(tasks))
        for (const task of tasks) if (typeof task === 'number') into.push(task);
}

async function signIn(page: Page, account: Account, site = LoadSite) {
    await page.goto(`${site}/en-US/login`);
    await page.locator('#login-username-field').fill(account.username);
    await page.locator('#login-password-field').fill(account.password);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/profile$/, {
        timeout: 60_000,
        waitUntil: 'domcontentloaded',
    });
}

/** Type a line at the end of the program, as a student adding code does. */
async function burst(page: Page, n: number) {
    const input = page.locator('textarea.keyboard-input').first();
    await input.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(`\nline${n}: ${n} · 2`, {
        delay: between(60, 180),
    });
}

async function message(page: Page, n: number) {
    await page.getByTestId('collaborate-toggle').click();
    const editor = page.locator('#new-message');
    await editor.waitFor({ timeout: 20_000 });
    await editor.click();
    await page.keyboard.type(`check ${n}`, { delay: 50 });
    await page
        .locator('button[aria-label^="send a message to your collaborators"]')
        .click();
    await page.getByTestId('collaborate-toggle').click();
}

async function student(
    browser: Browser,
    account: Account,
    gallery: Promise<string | undefined>,
    end: number,
): Promise<StudentReport> {
    const report: StudentReport = {
        username: account.username,
        signInMs: undefined,
        signInError: undefined,
        projectId: undefined,
        bursts: 0,
        messages: 0,
        pageErrors: [],
        failure: undefined,
    };
    const page = await newPage(browser);
    page.on('pageerror', (error) => report.pageErrors.push(error.message));
    const started = Date.now();
    try {
        await signIn(page, account);
        report.signInMs = Date.now() - started;
    } catch (error) {
        report.signInError = String(error);
        return report;
    }
    try {
        const galleryId = await gallery;
        if (galleryId === undefined) throw new Error('no class gallery');
        await page.goto(`${LoadSite}/en-US/gallery/${galleryId}`);
        await page
            .locator('[data-testid="addproject"][aria-disabled="false"]')
            .click({ timeout: 60_000 });
        await page.waitForURL(/\/project\/[^/?]+/, { timeout: 60_000 });
        report.projectId = new URL(page.url()).pathname.split('/').pop();
        await page
            .locator('[data-testid="editor"]:not(.readonly)')
            .first()
            .waitFor({ timeout: 60_000 });
        let nextMessage = Date.now() + between(120_000, 480_000);
        while (Date.now() < end) {
            if (quiet) {
                await sleep(30_000);
                continue;
            }
            await burst(page, report.bursts++);
            if (Date.now() > nextMessage) {
                await message(page, report.messages++);
                nextMessage = Date.now() + between(240_000, 600_000);
            }
            await sleep(between(5_000, 25_000));
        }
    } catch (error) {
        report.failure = String(error).slice(0, 400);
    }
    return report;
}

async function teacher(
    browser: Browser,
    account: Account,
    classId: string,
    gallery: (id: string | undefined) => void,
    end: number,
): Promise<TeacherReport> {
    const report: TeacherReport = {
        galleryId: undefined,
        opens: [],
        longTasks: { count: 0, totalMs: 0, maxMs: 0 },
        pageErrors: [],
        failure: undefined,
    };
    const page = await newPage(browser);
    page.on('pageerror', (error) => report.pageErrors.push(error.message));
    try {
        await signIn(page, account, TeacherSite);
        await page.goto(`${TeacherSite}/en-US/teach/class/${classId}`);
        // The label is the fallback until the test id reaches the test site.
        await page
            .getByTestId('class-new-gallery')
            .or(page.getByRole('button', { name: 'new gallery' }))
            .click({ timeout: 60_000 });
        await page.waitForURL(/\/gallery\/[^/?]+/, { timeout: 60_000 });
        report.galleryId = new URL(page.url()).pathname.split('/').pop();
        gallery(report.galleryId);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        if (profile) {
            await cdp.send('Profiler.enable');
            await cdp.send('Profiler.start');
        }
        const galleryURL = page.url();
        const durations: number[] = [];
        if (heap) {
            await cdp.send('HeapProfiler.enable');
            await sleep(90_000);
            await snapshot(cdp, `${runId}-teacher-early`);
        }
        while (Date.now() < end) {
            await sleep(between(60_000, 120_000));
            const tiles = page.getByTestId('preview');
            const count = await tiles.count();
            if (count === 0) continue;
            const opened = Date.now();
            await tiles.nth(Math.floor(Math.random() * count)).click();
            await page.waitForURL(/\/project\//, { timeout: 60_000 });
            // A tile opens the project in play mode, so its stage is what shows.
            await page
                .getByTestId('output')
                .first()
                .waitFor({ timeout: 60_000 });
            report.opens.push(Date.now() - opened);
            await sleep(between(10_000, 30_000));
            await harvest(page, durations);
            // Back, as a teacher would, rather than a reload: that keeps one
            // document, so the long-task log and a profile span the session.
            await page.goBack();
            await page.waitForURL(galleryURL, { timeout: 60_000 });
        }
        await harvest(page, durations);
        if (heap) await snapshot(cdp, `${runId}-teacher-late`);
        if (profile) {
            const { profile: recorded } = await cdp.send('Profiler.stop');
            mkdirSync('tests/load/results', { recursive: true });
            writeFileSync(
                `tests/load/results/${runId}-teacher.cpuprofile`,
                JSON.stringify(recorded),
            );
        }
        report.longTasks = {
            count: durations.length,
            totalMs: Math.round(durations.reduce((a, b) => a + b, 0)),
            maxMs: Math.round(Math.max(0, ...durations)),
        };
    } catch (error) {
        gallery(undefined);
        report.failure = String(error).slice(0, 400);
    }
    return report;
}

/** Wait for the teacher's gallery to be recorded on the class, from another machine. */
async function classGallery(classId: string, end: number) {
    const record = getFirestore(adminApp()).collection('classes').doc(classId);
    while (Date.now() < end) {
        const galleries: unknown = (await record.get()).get('galleries');
        if (Array.isArray(galleries) && typeof galleries[0] === 'string')
            return galleries[0];
        await sleep(5_000);
    }
    return undefined;
}

async function main() {
    if (
        runId === '' ||
        !Number.isInteger(index) ||
        !(part >= 0 && part < parts) ||
        minutes <= 0
    )
        throw new Error(
            'usage: driveClass.ts <runId> <classIndex> [part] [parts] [minutes]',
        );
    if (debugToken === '')
        throw new Error('WORDPLAY_LOAD_DEBUG_TOKEN is not set.');

    const run = await getFirestore(adminApp())
        .collection(LoadRunsCollection)
        .doc(runId)
        .get();
    const entry: unknown = run.get(`classes.${index}`);
    const classId =
        typeof entry === 'object' && entry !== null && 'classId' in entry
            ? entry.classId
            : undefined;
    const size =
        typeof entry === 'object' && entry !== null && 'size' in entry
            ? entry.size
            : undefined;
    if (typeof classId !== 'string' || typeof size !== 'number')
        throw new Error(
            `Run ${runId} has no class ${index}; run setupRun.ts first.`,
        );

    const names = classAccounts(runId, index, size);
    const account = (username: string): Account => ({
        uid: '',
        username,
        password: passwordFor(username),
    });
    const mine = names.students
        .filter((_, n) => n % parts === part)
        .map(account);

    const browser = await chromium.launch();
    const end = Date.now() + minutes * 60_000;
    let announce: (id: string | undefined) => void = () => {};
    const gallery =
        part === 0
            ? new Promise<string | undefined>((done) => (announce = done))
            : classGallery(classId, Date.now() + 5 * 60_000);

    const [teacherReport, ...studentReports] = await Promise.all([
        part === 0
            ? teacher(browser, account(names.teacher), classId, announce, end)
            : undefined,
        ...mine.map((student_) => student(browser, student_, gallery, end)),
    ]);
    await browser.close();

    const signIns = studentReports.flatMap((r) =>
        r.signInMs === undefined ? [] : [r.signInMs],
    );
    const summary = {
        runId,
        index,
        part,
        minutes,
        signIns: {
            ok: signIns.length,
            failed: studentReports.filter((r) => r.signInError !== undefined)
                .length,
            slowestMs: Math.max(0, ...signIns),
        },
        studentsFailed: studentReports.filter((r) => r.failure !== undefined)
            .length,
        bursts: studentReports.reduce((n, r) => n + r.bursts, 0),
        messages: studentReports.reduce((n, r) => n + r.messages, 0),
        pageErrors: [
            ...(teacherReport?.pageErrors ?? []),
            ...studentReports.flatMap((r) => r.pageErrors),
        ].length,
        teacher: teacherReport,
    };
    mkdirSync('tests/load/results', { recursive: true });
    writeFileSync(
        `tests/load/results/${runId}-c${index}p${part}.json`,
        JSON.stringify({ summary, students: studentReports }, null, 2),
    );
    // Also on the run's record, so a machine that is deleted after the run
    // leaves its report where the others' are. Students are named there by
    // username only; passwords are never written anywhere.
    await run.ref
        .collection('reports')
        .doc(`c${index}p${part}`)
        .set(JSON.parse(JSON.stringify({ summary, students: studentReports })));
    console.log(JSON.stringify(summary, null, 2));
}

await main();
