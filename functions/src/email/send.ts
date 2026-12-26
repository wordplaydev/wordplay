import { randomUUID } from 'node:crypto';
import { From, ReplyTo } from './addresses.js';
import { MailAttempts, isPassingMailError, mailRetryDelay } from './retry.js';

/**
 * The one way mail leaves Wordplay.
 *
 * `sendEmails` is the primitive rather than `sendEmail` because fan-out is
 * ordinary here, not exceptional: reporting something notifies every curator of
 * a gallery, a decision notifies every reporter, and publishing a how-to
 * notifies a whole class. Resend limits requests per second, so sending one
 * at a time would put seconds inside a callable someone is waiting on, and a
 * class signing in at once would meet the limit. Its batch endpoint takes 100
 * distinct emails per request instead, and a batch the limit refused is tried
 * again after a wait.
 *
 * NOTHING OUTSIDE `functions/` MAY IMPORT THIS. It reaches `resend`, which the
 * root `npm ci` does not install, and anything a root script or test imports
 * joins `svelte-check`'s program along with its whole import cone.
 * `emailImports.test.ts` enforces it.
 */

export type OutgoingEmail = {
    to: string;
    subject: string;
    html: string;
    text: string;
    /** Set on optional mail, so a client can offer to unsubscribe. */
    unsubscribe: string | undefined;
};

/** Resend's documented ceiling for one batch request. */
const BatchSize = 100;

function headersFor(email: OutgoingEmail): Record<string, string> | undefined {
    return email.unsubscribe === undefined
        ? undefined
        : { 'List-Unsubscribe': `<mailto:${email.unsubscribe}>` };
}

/** Send one. A thin wrapper, so a caller with a single recipient reads simply. */
export async function sendEmail(email: OutgoingEmail): Promise<boolean> {
    return sendEmails([email]);
}

/**
 * Send many. Returns whether everything went. A failure is logged and never
 * thrown; a caller whose mail is the whole point of the call (a sign-in link)
 * reads the answer and says so, and a caller for whom mail is a courtesy
 * ignores it.
 */
export async function sendEmails(emails: OutgoingEmail[]): Promise<boolean> {
    if (emails.length === 0) return true;

    if (process.env.FUNCTIONS_EMULATOR === 'true') {
        // No key locally, and a test must never depend on outbound mail.
        for (const email of emails)
            console.log(
                [
                    '',
                    `┌─ [emulator] email to ${email.to}`,
                    `│  subject: ${email.subject}`,
                    ...email.text.split('\n').map((line) => `│  ${line}`),
                    '└─ (not sent)',
                    '',
                ].join('\n'),
            );
        return true;
    }

    const apiKey = process.env.RESEND_API_KEY ?? '';
    if (apiKey === '') {
        // Distinct from a send failure on purpose: this one means the function
        // did not declare `secrets: [resendKey]`, which deploys green and then
        // silently never sends.
        console.error(
            `No RESEND_API_KEY: ${emails.length} email(s) not sent. Does this function declare the secret?`,
        );
        return false;
    }

    try {
        // Loaded here rather than at module scope so this module can be
        // imported without the mail SDK present, and so the emulator path above
        // never touches it.
        const { Resend } = await import('resend');
        const resend = new Resend(apiKey);
        let sent = true;
        for (let start = 0; start < emails.length; start += BatchSize) {
            const chunk = emails.slice(start, start + BatchSize);
            const payload = chunk.map((email) => ({
                from: From,
                replyTo: ReplyTo,
                to: email.to,
                subject: email.subject,
                html: email.html,
                text: email.text,
                ...(headersFor(email) === undefined
                    ? {}
                    : { headers: headersFor(email) }),
            }));
            // One key for every try of this batch, so a try whose answer was
            // lost on the way back is not sent a second time.
            const idempotencyKey = randomUUID();
            for (let attempt = 1; attempt <= MailAttempts; attempt++) {
                let failure: { name: string | undefined; detail: unknown };
                try {
                    const result = await resend.batch.send(payload, {
                        // One unreachable address must not cost the other
                        // ninety-nine their mail; failures come back per
                        // index instead.
                        batchValidation: 'permissive',
                        idempotencyKey,
                    });
                    if (!result.error) break;
                    failure = {
                        name: result.error.name,
                        detail: result.error,
                    };
                } catch (error) {
                    failure = { name: undefined, detail: error };
                }
                if (
                    attempt === MailAttempts ||
                    !isPassingMailError(failure.name)
                ) {
                    console.error(
                        'Could not send a batch of email',
                        failure.detail,
                    );
                    sent = false;
                    break;
                }
                await new Promise((resolve) =>
                    setTimeout(resolve, mailRetryDelay(attempt)),
                );
            }
        }
        return sent;
    } catch (error) {
        console.error('Could not send email', error);
        return false;
    }
}
