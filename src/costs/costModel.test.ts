import { describe, expect, test } from 'vitest';
import {
    DaysPerMonth,
    lessonUse,
    monthlyCost,
    SchoolDaysPerMonth,
    type Usage,
} from './costModel';
import { Prices } from './prices';
import { Rates } from './rates';

const Quiet: Usage = {
    classes: 0,
    studentsPerClass: 30,
    lessonsPerWeek: 0,
    minutesPerLesson: 50,
    creators: 0,
    creatorHoursPerWeek: 0,
};

describe('monthlyCost', () => {
    test('nothing used costs only the fixed services', () => {
        const estimate = monthlyCost(Quiet, Rates, Prices);
        expect(estimate.services.reads).toBe(0);
        expect(estimate.services.writes).toBe(0);
        expect(estimate.total).toBeCloseTo(estimate.services.fixed);
        expect(estimate.services.fixed).toBeGreaterThan(8);
    });

    test('one small class stays inside the free allowances', () => {
        const estimate = monthlyCost(
            { ...Quiet, classes: 1, lessonsPerWeek: 2 },
            Rates,
            Prices,
        );
        expect(estimate.services.reads).toBe(0);
        expect(estimate.services.writes).toBe(0);
    });

    test('cost grows with classes', () => {
        const ten = monthlyCost(
            { ...Quiet, classes: 10, lessonsPerWeek: 3 },
            Rates,
            Prices,
        );
        const hundred = monthlyCost(
            { ...Quiet, classes: 100, lessonsPerWeek: 3 },
            Rates,
            Prices,
        );
        expect(hundred.total).toBeGreaterThan(ten.total);
        expect(hundred.classHours).toBeCloseTo(ten.classHours * 10);
    });

    // The point of pricing each day separately: two classes a day pass the daily free reads on
    // school days, though averaged over the whole month they would stay under them.
    test('a school day is priced as a school day, not as an average day', () => {
        const usage = { ...Quiet, classes: 2, lessonsPerWeek: 5 };
        const estimate = monthlyCost(usage, Rates, Prices);
        const perSchoolDay = lessonUse(Rates, 2 * 30, (2 * 30 * 50) / 60).reads;
        const averageDay = (perSchoolDay * SchoolDaysPerMonth) / DaysPerMonth;
        expect(perSchoolDay).toBeGreaterThan(50_000);
        expect(averageDay).toBeLessThan(50_000);
        expect(estimate.services.reads).toBeGreaterThan(0);
    });

    test('mail and checks are free until their allowances run out', () => {
        const small = monthlyCost({ ...Quiet, creators: 100 }, Rates, Prices);
        expect(small.services.mail).toBe(0);
        expect(small.services.checks).toBe(0);
        const large = monthlyCost({ ...Quiet, creators: 5_000 }, Rates, Prices);
        expect(large.services.mail).toBe(20);
        expect(large.services.checks).toBe(8);
    });
});

/**
 * The rates come from the 20-class run, so they are checked here against the two
 * runs they were not taken from. The tolerance is wide because a single class
 * varies: these runs sit 8 to 38 percent from the model.
 */
describe('rates predict the load tests they were not measured from', () => {
    test.each([
        {
            run: 'calibration machine, 2 classes for 15 minutes',
            studentLessons: 60,
            studentHours: 15,
            reads: 28_832,
            writes: 3_810,
        },
        {
            run: 'one class for 30 minutes',
            studentLessons: 30,
            studentHours: 15,
            reads: 21_357,
            writes: 6_249,
        },
    ])('$run', ({ studentLessons, studentHours, reads, writes }) => {
        const use = lessonUse(Rates, studentLessons, studentHours);
        expect(Math.abs(use.reads - reads) / reads).toBeLessThan(0.4);
        expect(Math.abs(use.writes - writes) / writes).toBeLessThan(0.4);
    });
});

describe('every number says where it came from', () => {
    const IsoDate = /^\d{4}-\d{2}-\d{2}$/;
    test.each(Object.entries(Rates))('rate %s', (_, rate) => {
        expect(rate.source.length).toBeGreaterThan(0);
        expect(rate.date).toMatch(IsoDate);
        expect(rate.value).toBeGreaterThanOrEqual(0);
    });
    test.each(Object.entries(Prices))('price %s', (_, price) => {
        expect(price.source.length).toBeGreaterThan(0);
        expect(price.checked).toMatch(IsoDate);
        expect(price.dollars).toBeGreaterThan(0);
    });
});
