import { expect, test } from 'vitest';
import evaluateCode from '#runtime/evaluate.ts';

// Part B (#1237 example support): logarithms, exponentials, and the remaining
// trigonometric functions on the Number basis.
test.each([
    // Logarithm with a base.
    ['8.log(2)', '3'],
    ['100.log(10)', '2'],
    ['81.log(3)', '4'],
    // Natural logarithm when no base is given.
    ['1.log()', '0'],
    // exp is the inverse of the natural log.
    ['0.exp()', '1'],
    ['(1.exp()).log()', '1'],
    // Tangent and inverse trig round-trip.
    ['0.tan()', '0'],
    ['0.arcsin()', '0'],
    ['1.arccos()', '0'],
    ['0.arctan()', '0'],
])('%s = %s', (code, expected) => {
    expect(evaluateCode(code)?.toString()).toBe(expected);
});

// Logarithms are unitless even when the input carries a unit, since a logarithm
// is only meaningful on a ratio.
test('log of a united number is unitless', () => {
    expect(evaluateCode('(8m).log(2)')?.toString()).toBe('3');
});

// limit, toward and rescale. The unit is asserted by the printed suffix — `'50s'`
// rather than `'50'` or `'50m'` is the whole unit test.
test.each([
    // limit keeps me between the bounds, and keeps my unit.
    ['12.limit(0 10)', '10'],
    ['-3.limit(0 10)', '0'],
    ['5.limit(0 10)', '5'],
    ['(12m).limit(0m 10m)', '10m'],

    // toward: 0% is me, 100% is the other, and it keeps going past either end.
    ['(0m).toward(10m 30%)', '3m'],
    ['(0m).toward(10m 0%)', '0m'],
    ['(0m).toward(10m 100%)', '10m'],
    ['(0m).toward(10m 150%)', '15m'],
    ['(10m).toward(0m 50%)', '5m'],

    // rescale takes its unit from the range you asked for, not from mine.
    ['(5m).rescale(0m 10m 0s 100s)', '50s'],
    ['(300hz).rescale(80hz 400hz -4m 5m)', '2.1875m'],
    // A zero-width range has no answer, so it gives back the low end.
    ['(5m).rescale(2m 2m 0s 100s)', '0s'],
])('%s = %s', (code, expected) => {
    expect(evaluateCode(code)?.toString()).toBe(expected);
});

// min and max compare numbers in my unit, and keep it.
test.each([
    ['1.min(2 3)', '1'],
    ['3.max(1 2)', '3'],
    ['(1m).min(2m)', '1m'],
    ['(3m).max(1m 2m)', '3m'],
    // With nothing to compare, the number is its own min and max.
    ['(5m).min()', '5m'],
    ['5.max()', '5'],
])('%s = %s', (code, expected) => {
    expect(evaluateCode(code)?.toString()).toBe(expected);
});

// A bound or a number in another unit is a mistake worth reporting rather than
// quietly ignoring.
test.each([
    ['(12m).limit(0m 10s)'],
    ['(0m).toward(10s 30%)'],
    ['(5m).rescale(0m 10s 0s 100s)'],
    ['(1m).min(2s)'],
    ['(1m).max(2s)'],
    ['(1m).min(2m 3s)'],
    ['1.max(2m)'],
])('%s is a type exception', (code) => {
    expect(evaluateCode(code)?.toString()).toContain('Exception');
});

// Sign and rounding keep the number's unit; `round` rounds a half away from zero.
test.each([
    ['-5.positive()', '5'],
    ['5m.positive()', '5m'],
    ['0.positive()', '0'],
    ['2.5.round()', '3'],
    ['-2.5.round()', '-3'],
    ['2.4.round()', '2'],
    ['1.4m.round()', '1m'],
    ['2.1.roundUp()', '3'],
    ['-2.1.roundUp()', '-2'],
    ['2.9.roundDown()', '2'],
    ['-2.9.roundDown()', '-3'],
    // Sine and cosine take radians, or a unitless number.
    ['(90° → #rad).sin()', '1'],
    ['(0° → #rad).cos()', '1'],
    ['0.sin()', '0'],
    ['0.cos()', '1'],
    // A number converts to the counting numbers up to it.
    ['5 → []', '[1 2 3 4 5]'],
    ['2.5 → []', '[1 2]'],
    ['0 → []', '[]'],
    ['-3 → []', '[]'],
    ['3m → []', '[1m 2m 3m]'],
])('%s = %s', (code, expected) => {
    expect(evaluateCode(code)?.toString()).toBe(expected);
});
