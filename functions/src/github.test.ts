import { describe, expect, test } from 'vitest';
import { getPullRequestBase } from './github';

/** A fetcher that answers for the branches given, and 404s for the rest. */
function repoWith(branches: Record<string, string>) {
    const asked: string[] = [];
    const fetcher = async (_token: string, url: string): Promise<unknown> => {
        asked.push(url);
        const branch = url.split('/git/ref/heads/')[1] ?? '';
        const sha = branches[branch];
        if (sha === undefined) throw new Error(`GitHub API 404 at ${url}`);
        return { object: { sha } };
    };
    return { fetcher, asked };
}

describe('getPullRequestBase', () => {
    test('prefers dev, where contributions land', async () => {
        const { fetcher } = repoWith({ dev: 'd', main: 'm' });
        expect(await getPullRequestBase('t', 'repo', fetcher)).toEqual({
            branch: 'dev',
            sha: 'd',
        });
    });

    test('falls back to main in a repository with no dev', async () => {
        const { fetcher } = repoWith({ main: 'm' });
        expect(await getPullRequestBase('t', 'repo', fetcher)).toEqual({
            branch: 'main',
            sha: 'm',
        });
    });

    test('fails when neither exists', async () => {
        const { fetcher } = repoWith({});
        await expect(
            getPullRequestBase('t', 'repo', fetcher),
        ).rejects.toThrow();
    });
});
