/**
 * How much of each service Wordplay uses for each unit of activity. A rate is
 * either measured, with the run it came from, or estimated, with the reason,
 * so the calculator can be re-measured whenever the architecture changes.
 * Re-measure after any change to listeners, saves, presence or chat
 * (tests/load/README.md says how).
 */

export type Rate = {
    readonly value: number;
    readonly unit: string;
    readonly basis: 'measured' | 'estimated';
    /** The load-test run, metric or argument the value comes from. */
    readonly source: string;
    /** ISO date it was measured or estimated. */
    readonly date: string;
};

/** The 20-class run on test.wordplay.dev: 20 lessons of 30 minutes, 30 students each, at commit cd6f443e4. */
const TwentyClasses =
    '20-class load test, 2026-12-27 02:09–02:45 UTC, wordplay-dev Cloud Monitoring';

export const Rates = {
    /** Signing in, opening the gallery and the project: 104,308 reads over 20 lessons of 30, beyond the steady half hour. */
    readsPerStudentLesson: {
        value: 104_308 / 20 / 30,
        unit: 'document reads per student per lesson',
        basis: 'measured',
        source: TwentyClasses,
        date: '2026-12-27',
    },
    writesPerStudentLesson: {
        value: 4_725 / 20 / 30,
        unit: 'document writes per student per lesson',
        basis: 'measured',
        source: TwentyClasses,
        date: '2026-12-27',
    },
    /** The steady half hour: 272,178 reads over 10 class-hours of 30 students. */
    readsPerStudentHour: {
        value: 272_178 / 10 / 30,
        unit: 'document reads per student-hour',
        basis: 'measured',
        source: `${TwentyClasses}, 02:12–02:42`,
        date: '2026-12-27',
    },
    writesPerStudentHour: {
        value: 72_786 / 10 / 30,
        unit: 'document writes per student-hour',
        basis: 'measured',
        source: `${TwentyClasses}, 02:12–02:42`,
        date: '2026-12-27',
    },
    /** No deletes were recorded in a lesson; logs are compacted and presence expires later, which this undercounts. */
    deletesPerStudentHour: {
        value: 0,
        unit: 'document deletes per student-hour',
        basis: 'measured',
        source: `${TwentyClasses}, 02:12–02:42`,
        date: '2026-12-27',
    },
    /** 243 calls (mostly galleryEdited) over 10 class-hours of 30. */
    callsPerStudentHour: {
        value: 243 / 10 / 30,
        unit: 'function calls per student-hour',
        basis: 'measured',
        source: `${TwentyClasses}, 02:12–02:42`,
        date: '2026-12-27',
    },
    /** A creator working alone has no classmates' cards or chat to receive, so half a student's reads. */
    readsPerCreatorHour: {
        value: 272_178 / 10 / 30 / 2,
        unit: 'document reads per independent creator-hour',
        basis: 'estimated',
        source: 'half the measured student-hour rate',
        date: '2026-12-27',
    },
    writesPerCreatorHour: {
        value: 72_786 / 10 / 30,
        unit: 'document writes per independent creator-hour',
        basis: 'estimated',
        source: 'the measured student-hour rate',
        date: '2026-12-27',
    },
    /** Pages and code are cached for a year, so most of a lesson is locale text and a few chunks. */
    megabytesPerStudentLesson: {
        value: 2,
        unit: 'megabytes sent per student per lesson',
        basis: 'estimated',
        source: 'not yet measured; a first visit is about 3 MB and later ones reuse the cache',
        date: '2026-12-27',
    },
    /** App Check refreshes its token about weekly on each device. */
    checksPerAccountMonth: {
        value: 4.35,
        unit: 'reCAPTCHA assessments per active account per month',
        basis: 'estimated',
        source: '7-day App Check token on one device',
        date: '2026-12-27',
    },
    /** Students sign in by username; teachers and creators by an emailed link. */
    mailsPerTeacherMonth: {
        value: 4,
        unit: 'emails per teacher per month',
        basis: 'estimated',
        source: 'about one emailed sign-in link a week',
        date: '2026-12-27',
    },
    mailsPerCreatorMonth: {
        value: 1,
        unit: 'emails per independent creator per month',
        basis: 'estimated',
        source: 'about one emailed sign-in link a month',
        date: '2026-12-27',
    },
    /** 0.2 chunks of 2,000 characters a day, each 1,800 tokens in and 800 out. */
    translationInputPerCreatorDay: {
        value: 0.2 * 1_800,
        unit: 'translation input tokens per active account per day',
        basis: 'estimated',
        source: 'Chen and Luo, Math 381 cost model (2026)',
        date: '2026-12-27',
    },
    translationOutputPerCreatorDay: {
        value: 0.2 * 800,
        unit: 'translation output tokens per active account per day',
        basis: 'estimated',
        source: 'Chen and Luo, Math 381 cost model (2026)',
        date: '2026-12-27',
    },
    /** Three projects of about 50 KB each. */
    gibStoredPerAccount: {
        value: (3 * 50_000) / 2 ** 30,
        unit: 'GiB stored per account',
        basis: 'estimated',
        source: 'not yet measured',
        date: '2026-12-27',
    },
    /** getPagePreview keeps one instance warm in production. */
    warmInstances: {
        value: 1,
        unit: 'instances kept warm all month',
        basis: 'measured',
        source: 'functions/src/index.ts, getPagePreview minInstances',
        date: '2026-12-27',
    },
    scheduledJobs: {
        value: 9,
        unit: 'scheduled jobs',
        basis: 'measured',
        source: 'functions/src/index.ts, onSchedule',
        date: '2026-12-27',
    },
} as const satisfies Record<string, Rate>;

export type RateTable = { readonly [Key in keyof typeof Rates]: Rate };
