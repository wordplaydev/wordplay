import { canonicalOrigin } from '../../origin.js';
import { emailSection, field, substitute } from '../copy.js';
import type { EmailMessage } from '../layout.js';

/**
 * The two emails about asking to teach: one to the teacher who was approved,
 * and one to whoever reads `hi@` saying that requests are waiting.
 */

const DefaultApproved = {
    subject: 'You can now teach with Wordplay',
    heading: 'Welcome, teacher',
    body: 'Your request was approved. You can now create classes, make accounts for your students, and see the projects they share with their class.',
    open: 'Create a class',
};

/** Told to a teacher whose request was approved, in their own language. */
export async function teacherApproved(
    locale: string | undefined,
): Promise<EmailMessage> {
    const [copy, notice] = await Promise.all([
        emailSection('ui.email.teacher', locale),
        emailSection('ui.email.notice', locale),
    ]);
    const prefix = `${canonicalOrigin()}${locale === undefined ? '' : `/${locale}`}`;
    const fill = (name: keyof typeof DefaultApproved) =>
        field(copy, name, DefaultApproved[name]);
    const url = `${prefix}/teach`;
    return {
        subject: fill('subject'),
        language: locale,
        preheader: fill('heading'),
        blocks: [
            { kind: 'heading', text: fill('heading') },
            { kind: 'paragraph', text: fill('body') },
            { kind: 'button', label: fill('open'), url },
            { kind: 'url', url },
        ],
        // Sent with the other decisions about a creator, which can be turned off.
        manageURL: `${prefix}/profile`,
        manageLabel: field(
            notice,
            'manage',
            'Change your notification settings',
        ),
    };
}

/** Told to whoever reads `hi@`. English only, like feedback: it has one reader. */
export function teachersWaiting(count: number): EmailMessage {
    const url = `${canonicalOrigin()}/admin`;
    const waiting = substitute(
        '$#count[1 teacher is|$count teachers are] waiting',
        { count },
        'en',
    );
    return {
        subject: `${waiting} to be approved`,
        language: 'en-US',
        preheader: waiting,
        blocks: [
            { kind: 'heading', text: 'Teacher requests' },
            {
                kind: 'paragraph',
                text: `${waiting} for someone to decide whether they may create classes.`,
            },
            { kind: 'button', label: 'Review them', url },
            { kind: 'url', url },
        ],
        manageURL: undefined,
        manageLabel: undefined,
    };
}
