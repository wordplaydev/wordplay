/**
 * What a month of Wordplay costs, after Chen and Luo's model (Math 381, 2026):
 * the bill is a sum of price × (use − free allowance)₊. Firestore's allowance is
 * daily, so a busy school day and a quiet weekend are priced separately and then
 * added, which is what keeps the estimate honest about the convexity their
 * Monte Carlo existed to capture.
 */
import {
    FlatChecksPerMonth,
    FreeMailPerDay,
    ProMailPerMonth,
    type Price,
    type PriceTable,
} from './prices';
import type { RateTable } from './rates';

export type Usage = {
    /** Classes that meet in a typical week. */
    readonly classes: number;
    readonly studentsPerClass: number;
    readonly lessonsPerWeek: number;
    readonly minutesPerLesson: number;
    /** People who use Wordplay outside a class. */
    readonly creators: number;
    readonly creatorHoursPerWeek: number;
};

export type Service =
    | 'reads'
    | 'writes'
    | 'deletes'
    | 'storage'
    | 'functions'
    | 'hosting'
    | 'mail'
    | 'checks'
    | 'translation'
    | 'fixed';

export type Estimate = {
    readonly total: number;
    readonly services: Readonly<Record<Service, number>>;
    /** Lessons a month, and the hours of classwork in them. */
    readonly lessons: number;
    readonly classHours: number;
};

export const DaysPerMonth = 365.25 / 12;
/** Lessons fall on weekdays only. */
export const SchoolDaysPerMonth = (DaysPerMonth * 5) / 7;

/** What one day's use of a daily-allowance price costs. */
function daily(price: Price, use: number): number {
    const free = price.free?.per === 'day' ? price.free.amount : 0;
    return Math.max(0, use - free) * price.dollars;
}

/** What one month's use of a monthly-allowance price costs. */
function monthly(price: Price, use: number): number {
    const free = price.free?.per === 'month' ? price.free.amount : 0;
    return Math.max(0, use - free) * price.dollars;
}

/** Resend: free under 3,000 a month and 100 a day, then a plan, then per email. */
function mailCost(prices: PriceTable, perMonth: number): number {
    const free = prices.mailPlan.free?.amount ?? 0;
    if (perMonth <= free && perMonth / SchoolDaysPerMonth <= FreeMailPerDay)
        return 0;
    return (
        prices.mailPlan.dollars +
        Math.max(0, perMonth - ProMailPerMonth) * prices.mailOverage.dollars
    );
}

/** reCAPTCHA: free, then a flat fee, then per assessment. */
function checkCost(prices: PriceTable, perMonth: number): number {
    const free = prices.checkStep.free?.amount ?? 0;
    if (perMonth <= free) return 0;
    return (
        prices.checkStep.dollars +
        Math.max(0, perMonth - FlatChecksPerMonth) * prices.checkOverage.dollars
    );
}

export function monthlyCost(
    usage: Usage,
    rates: RateTable,
    prices: PriceTable,
): Estimate {
    const students = usage.classes * usage.studentsPerClass;
    const accounts = students + usage.creators + usage.classes;

    // A school day carries its share of the week's lessons; every day carries creators' work.
    const lessonsPerSchoolDay = (usage.classes * usage.lessonsPerWeek) / 5;
    const studentLessonsPerSchoolDay =
        lessonsPerSchoolDay * usage.studentsPerClass;
    const studentHoursPerSchoolDay =
        (studentLessonsPerSchoolDay * usage.minutesPerLesson) / 60;
    const creatorHoursPerDay = (usage.creators * usage.creatorHoursPerWeek) / 7;

    const creatorReads = creatorHoursPerDay * rates.readsPerCreatorHour.value;
    const creatorWrites = creatorHoursPerDay * rates.writesPerCreatorHour.value;
    const schoolReads =
        studentLessonsPerSchoolDay * rates.readsPerStudentLesson.value +
        studentHoursPerSchoolDay * rates.readsPerStudentHour.value +
        creatorReads;
    const schoolWrites =
        studentLessonsPerSchoolDay * rates.writesPerStudentLesson.value +
        studentHoursPerSchoolDay * rates.writesPerStudentHour.value +
        creatorWrites;
    const schoolDeletes =
        studentHoursPerSchoolDay * rates.deletesPerStudentHour.value;

    const quietDays = DaysPerMonth - SchoolDaysPerMonth;
    const byDay = (price: Price, school: number, quiet: number) =>
        SchoolDaysPerMonth * daily(price, school) +
        quietDays * daily(price, quiet);

    const reads = byDay(prices.firestoreRead, schoolReads, creatorReads);
    const writes = byDay(prices.firestoreWrite, schoolWrites, creatorWrites);
    const deletes = byDay(prices.firestoreDelete, schoolDeletes, 0);

    const studentHoursPerMonth = studentHoursPerSchoolDay * SchoolDaysPerMonth;
    const creatorHoursPerMonth = creatorHoursPerDay * DaysPerMonth;
    const functions = monthly(
        prices.functionCall,
        (studentHoursPerMonth + creatorHoursPerMonth) *
            rates.callsPerStudentHour.value,
    );

    const schoolGiB =
        (studentLessonsPerSchoolDay * rates.megabytesPerStudentLesson.value) /
        1024;
    const hosting =
        SchoolDaysPerMonth * daily(prices.hostingTransfer, schoolGiB);

    const storage = monthly(
        prices.firestoreStorage,
        accounts * rates.gibStoredPerAccount.value,
    );
    const mail = mailCost(
        prices,
        usage.classes * rates.mailsPerTeacherMonth.value +
            usage.creators * rates.mailsPerCreatorMonth.value,
    );
    const checks = checkCost(
        prices,
        accounts * rates.checksPerAccountMonth.value,
    );

    // Anyone who used Wordplay that day might translate; school days count students too.
    const activePerSchoolDay =
        lessonsPerSchoolDay * usage.studentsPerClass + creatorHoursPerDay;
    const activeDays =
        activePerSchoolDay * SchoolDaysPerMonth +
        creatorHoursPerDay * quietDays;
    const translation =
        activeDays *
        (rates.translationInputPerCreatorDay.value *
            prices.translationInput.dollars +
            rates.translationOutputPerCreatorDay.value *
                prices.translationOutput.dollars);

    const fixed =
        rates.warmInstances.value *
            DaysPerMonth *
            86_400 *
            prices.idleInstanceSecond.dollars +
        monthly(prices.schedulerJob, rates.scheduledJobs.value);

    const services: Record<Service, number> = {
        reads,
        writes,
        deletes,
        storage,
        functions,
        hosting,
        mail,
        checks,
        translation,
        fixed,
    };
    const lessons = lessonsPerSchoolDay * SchoolDaysPerMonth;
    return {
        total: Object.values(services).reduce((sum, cost) => sum + cost, 0),
        services,
        lessons,
        classHours: (lessons * usage.minutesPerLesson) / 60,
    };
}

/** Firestore use the model predicts for a set of lessons, for comparing with a load test. */
export function lessonUse(
    rates: RateTable,
    studentLessons: number,
    studentHours: number,
): { reads: number; writes: number } {
    return {
        reads:
            studentLessons * rates.readsPerStudentLesson.value +
            studentHours * rates.readsPerStudentHour.value,
        writes:
            studentLessons * rates.writesPerStudentLesson.value +
            studentHours * rates.writesPerStudentHour.value,
    };
}
