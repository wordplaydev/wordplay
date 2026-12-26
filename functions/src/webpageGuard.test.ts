import { expect, test } from 'vitest';
import { fetchableURL, isPrivateAddress } from './webpageGuard.js';

test.each([
    '10.1.2.3',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:10.0.0.1',
    'not an address',
])('%s is refused', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
});

test.each([
    '93.184.216.34',
    '172.32.0.1',
    '8.8.8.8',
    '2606:2800:220:1::1',
    '::ffff:8.8.8.8',
])('%s is allowed', (address) => {
    expect(isPrivateAddress(address)).toBe(false);
});

test('only plain http and https URLs on default ports are fetched', () => {
    expect(fetchableURL('https://example.com/page')?.hostname).toBe(
        'example.com',
    );
    expect(fetchableURL('http://example.com')).toBeDefined();
    expect(fetchableURL('ftp://example.com')).toBeUndefined();
    expect(fetchableURL('file:///etc/passwd')).toBeUndefined();
    expect(fetchableURL('http://example.com:8080')).toBeUndefined();
    expect(fetchableURL('http://user:pass@example.com')).toBeUndefined();
    expect(fetchableURL('nonsense')).toBeUndefined();
    expect(fetchableURL(undefined)).toBeUndefined();
});
