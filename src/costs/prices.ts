/**
 * What each service Wordplay runs on charges, as its owner publishes it. Every
 * price names where it came from and when it was last checked, because prices
 * change and a calculator that hides how old its numbers are misleads donors.
 */

export type Allowance = {
    /** How much is free before the price applies. */
    readonly amount: number;
    /** Whether the allowance resets daily or monthly. */
    readonly per: 'day' | 'month';
};

export type Price = {
    /** Dollars per unit beyond the allowance. */
    readonly dollars: number;
    readonly unit: string;
    readonly free?: Allowance;
    readonly source: string;
    /** ISO date the price was last compared with its source. */
    readonly checked: string;
};

const Catalog = 'Google Cloud Billing catalog API';

export const Prices = {
    /** Production's database is in nam5, a multi-region location, which costs twice a regional one. */
    firestoreRead: {
        dollars: 0.06 / 100_000,
        unit: 'document read',
        free: { amount: 50_000, per: 'day' },
        source: `${Catalog}, Cloud Firestore Read Ops North America 5`,
        checked: '2026-12-27',
    },
    firestoreWrite: {
        dollars: 0.18 / 100_000,
        unit: 'document write',
        free: { amount: 20_000, per: 'day' },
        source: `${Catalog}, Cloud Firestore Entity Writes North America 5`,
        checked: '2026-12-27',
    },
    firestoreDelete: {
        dollars: 0.02 / 100_000,
        unit: 'document delete',
        free: { amount: 20_000, per: 'day' },
        source: `${Catalog}, Cloud Firestore Entity Deletes North America 5`,
        checked: '2026-12-27',
    },
    firestoreStorage: {
        dollars: 0.18,
        unit: 'GiB stored for a month',
        free: { amount: 1, per: 'month' },
        source: `${Catalog}, Cloud Firestore Storage North America 5`,
        checked: '2026-12-27',
    },
    functionCall: {
        dollars: 0.4 / 1_000_000,
        unit: 'function call',
        free: { amount: 2_000_000, per: 'month' },
        source: `${Catalog}, Cloud Run Requests`,
        checked: '2026-12-27',
    },
    /** An instance kept warm costs this per second whether or not it serves anything. */
    idleInstanceSecond: {
        dollars: 2.5e-6 + 0.25 * 2.5e-6,
        unit: 'second of one idle instance with 1 vCPU and 256 MiB',
        source: `${Catalog}, Cloud Run Services Min Instance CPU and Memory`,
        checked: '2026-12-27',
    },
    schedulerJob: {
        dollars: 0.1,
        unit: 'scheduled job for a month',
        free: { amount: 3, per: 'month' },
        source: `${Catalog}, Cloud Scheduler Jobs`,
        checked: '2026-12-27',
    },
    hostingTransfer: {
        dollars: 0.15,
        unit: 'GiB sent to browsers',
        free: { amount: 0.3515625, per: 'day' },
        source: `${Catalog}, Firebase Hosting Outgoing Bandwidth`,
        checked: '2026-12-27',
    },
    /** Resend's plans are steps, so this is the step and the model applies the rule. */
    mailPlan: {
        dollars: 20,
        unit: 'month of the Pro plan, 50,000 emails',
        free: { amount: 3_000, per: 'month' },
        source: 'https://resend.com/pricing (free plan: 3,000 a month, 100 a day)',
        checked: '2026-12-27',
    },
    mailOverage: {
        dollars: 0.9 / 1_000,
        unit: 'email beyond 50,000 a month',
        source: 'https://resend.com/pricing',
        checked: '2026-12-27',
    },
    /** reCAPTCHA is also a step: free, then a flat fee, then per assessment. */
    checkStep: {
        dollars: 8,
        unit: 'month with 10,001 to 100,000 assessments',
        free: { amount: 10_000, per: 'month' },
        source: 'https://cloud.google.com/recaptcha/pricing',
        checked: '2026-12-27',
    },
    checkOverage: {
        dollars: 1 / 1_000,
        unit: 'assessment beyond 100,000 a month',
        source: 'https://cloud.google.com/recaptcha/pricing',
        checked: '2026-12-27',
    },
    translationInput: {
        dollars: 0.1 / 1_000_000,
        unit: 'Claude Haiku 5.5 input token',
        source: 'Anthropic model pricing, claude-haiku-5-5',
        checked: '2026-12-27',
    },
    translationOutput: {
        dollars: 0.5 / 1_000_000,
        unit: 'Claude Haiku 5.5 output token',
        source: 'Anthropic model pricing, claude-haiku-5-5',
        checked: '2026-12-27',
    },
} as const satisfies Record<string, Price>;

export type PriceTable = { readonly [Key in keyof typeof Prices]: Price };

/** Daily mail Resend's free plan allows. */
export const FreeMailPerDay = 100;
/** Emails the Pro plan includes each month. */
export const ProMailPerMonth = 50_000;
/** Assessments the flat reCAPTCHA fee covers each month. */
export const FlatChecksPerMonth = 100_000;
