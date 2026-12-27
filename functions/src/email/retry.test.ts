import { expect, test } from 'vitest';
import { isPassingMailError, mailRetryDelay } from './retry';

test('a rate limit or the provider’s own trouble is tried again', () => {
    expect(isPassingMailError('rate_limit_exceeded')).toBe(true);
    expect(isPassingMailError('internal_server_error')).toBe(true);
    // Thrown before any answer: the network.
    expect(isPassingMailError(undefined)).toBe(true);
});

test('a quota or a refused request is not', () => {
    expect(isPassingMailError('daily_quota_exceeded')).toBe(false);
    expect(isPassingMailError('monthly_quota_exceeded')).toBe(false);
    expect(isPassingMailError('validation_error')).toBe(false);
    expect(isPassingMailError('invalid_api_key')).toBe(false);
});

test('each wait is longer than the last and spread over its upper half', () => {
    expect(mailRetryDelay(1, () => 0)).toBe(250);
    expect(mailRetryDelay(1, () => 1)).toBe(500);
    expect(mailRetryDelay(2, () => 0)).toBe(750);
    expect(mailRetryDelay(2, () => 1)).toBe(1500);
});
