/**
 * Which commits on `dev` are work waiting to be released. Pure, so the rule is
 * tested directly; nextRelease.ts supplies the commits and asks git about main.
 */

/** A first-parent commit on `dev` that `main` lacks. */
export type DevCommit = {
    /** Committer date, ISO 8601. */
    date: string;
    /** Parent hashes, first parent first. */
    parents: string[];
};

/**
 * Drop the commits that bring a release into `dev` rather than new work: a merge
 * whose second parent `main` already holds, which is what syncDev.ts makes after
 * every release, whether it pushes the merge or opens a pull request for it.
 */
export function pendingMerges(
    commits: DevCommit[],
    isInMain: (hash: string) => boolean,
): DevCommit[] {
    return commits.filter((commit) => {
        const merged = commit.parents[1];
        return merged === undefined || !isInMain(merged);
    });
}
