import { expect, test } from 'vitest';
import { MeasureCache } from '#output/Output/getTextMetrics.ts';

test('a measurement is taken once and then remembered', () => {
    const cache = new MeasureCache<number>(10);
    let measures = 0;
    const measure = () => ++measures;
    expect(cache.get('a', measure)).toBe(1);
    expect(cache.get('a', measure)).toBe(1);
    expect(measures).toBe(1);
});

test('clearing forgets every measurement, as a font load must', () => {
    const cache = new MeasureCache<number>(10);
    let measures = 0;
    cache.get('a', () => ++measures);
    cache.clear();
    expect(cache.get('a', () => ++measures)).toBe(2);
});

test('a full cache forgets its oldest measurement first', () => {
    const cache = new MeasureCache<string>(2);
    cache.get('a', () => 'a');
    cache.get('b', () => 'b');
    cache.get('c', () => 'c');
    expect(cache.size).toBe(2);
    expect(cache.get('a', () => 'again')).toBe('again');
    expect(cache.get('c', () => 'again')).toBe('c');
});
