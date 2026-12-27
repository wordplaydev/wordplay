/**
 * When a failed send is worth another try, and how long to wait first.
 *
 * A module with no imports: the root test project runs `functions/src` tests,
 * where the mail SDK is not installed.
 */

/** How many times one batch is tried in all. */
export const MailAttempts = 3;

/** The provider's error names that describe a moment, not the request: its
 *  rate limit, or trouble of its own. A quota or a refused address fails the
 *  same way however often it is asked. */
const Passing = new Set([
    'rate_limit_exceeded',
    'application_error',
    'internal_server_error',
    'concurrent_idempotent_requests',
]);

/** Whether a failure with this name may pass. An error with no name was
 *  thrown before any answer came back, which is a network failure. */
export function isPassingMailError(name: string | undefined): boolean {
    return name === undefined || Passing.has(name);
}

/** The wait before try `attempt` (1 is the first retry): half a second, then
 *  a second and a half, each spread so a burst doesn't return as a burst. */
export function mailRetryDelay(
    attempt: number,
    random: () => number = Math.random,
): number {
    const ceiling = 500 * 3 ** (attempt - 1);
    return ceiling / 2 + random() * (ceiling / 2);
}
