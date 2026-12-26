/**
 * Where a load run points and how it signs in. Everything here is about the
 * test project: a run must never reach production, so the project id is checked
 * rather than trusted.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';

/** The only project a load run may touch. */
export const LoadProject = 'wordplay-dev';

/** The site the browsers open. */
export const LoadSite =
    process.env.WORDPLAY_LOAD_SITE ?? 'https://test.wordplay.dev';

/** Accounts a run makes sign in with these, so a load account is a username one. */
export const UsernameDomain = '@u.wordplay.dev';

/** The functions' region; createClass is called over HTTPS. */
export const FunctionsOrigin = `https://us-central1-${LoadProject}.cloudfunctions.net`;

/** The test project's public web config, read from the env file the deploy uses. */
export function publicConfig(): { apiKey: string; appId: string } {
    const text = readFileSync('.env.wordplay-dev', 'utf8');
    const value = (name: string) => {
        const match = text.match(new RegExp(`^${name}\\s*=\\s*(\\S+)`, 'm'));
        if (match?.[1] === undefined)
            throw new Error(`.env.wordplay-dev has no ${name}`);
        return match[1];
    };
    return {
        apiKey: value('PUBLIC_FIREBASE_API_KEY'),
        appId: value('PUBLIC_FIREBASE_APP_ID'),
    };
}

/**
 * The admin app for the test project. The key is given as JSON in
 * `WORDPLAY_LOAD_KEY` (CI) or as a path in `WORDPLAY_LOAD_KEY_FILE`, and is
 * refused unless it names the test project.
 */
export function adminApp(): App {
    const existing = getApps()[0];
    if (existing !== undefined) return existing;
    const json =
        process.env.WORDPLAY_LOAD_KEY ??
        readFileSync(
            process.env.WORDPLAY_LOAD_KEY_FILE ??
                'wordplay-dev-service-key.json',
            'utf8',
        );
    const key: unknown = JSON.parse(json);
    if (
        typeof key !== 'object' ||
        key === null ||
        !('project_id' in key) ||
        key.project_id !== LoadProject
    )
        throw new Error(`A load run only uses a key for ${LoadProject}.`);
    return initializeApp({ credential: cert(JSON.parse(json)) });
}

/** A run's accounts are named from its id, so they can be found and removed. */
export function runPrefix(runId: string): string {
    if (!/^[a-z0-9]{3,10}$/.test(runId))
        throw new Error('A run id is 3-10 lowercase letters and digits.');
    return `load${runId}`;
}

/**
 * An account's password, derived from the run's secret and its username, so
 * every job of a run can sign in as any of its accounts without passwords
 * being passed between jobs, where a log or an artifact could keep them.
 */
export function passwordFor(username: string): string {
    const secret = process.env.WORDPLAY_LOAD_DEBUG_TOKEN ?? '';
    if (secret === '') throw new Error('WORDPLAY_LOAD_DEBUG_TOKEN is not set.');
    return `ld-${createHmac('sha256', secret).update(username).digest('hex').slice(0, 24)}`;
}

/** The usernames of class `index` in run `runId`. */
export function classAccounts(runId: string, index: number, size: number) {
    const base = runPrefix(`${runId}c${index}`);
    return {
        teacher: `${base}t`,
        students: Array.from({ length: size }, (_, n) => `${base}s${n}`),
    };
}
