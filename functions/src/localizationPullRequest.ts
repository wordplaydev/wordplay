import type { StringAnalysis } from 'shared-types';

/** What a maintainer reads when a localization bundle arrives. Pure, so it can
 *  be tested. */

export type EditRow = {
    key: string;
    sourceEnglish: string;
    edited: string;
    backtranslation: string;
    analysis?: StringAnalysis | undefined;
};

export type ReviewRow = { key: string; sourceEnglish: string; text: string };

/** Something left out of the pull request because the text it was about has
 *  changed. `text` is the edit, or the text that was approved. */
export type SkippedRow = { key: string; kind: 'edit' | 'review'; text: string };

/** GitHub refuses a body over 65,536 characters. This leaves room for the
 *  closing lines and for how GitHub counts. */
export const MaxBodyLength = 60000;

/** Escape what would break a cell out of a Markdown table. Backslashes go first:
 *  examples are full of them, and one before a `|` would undo its escape. */
function escapeCell(text: string): string {
    return text
        .replace(/\\/g, '\\\\')
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, ' ')
        .replace(/`/g, '\\`');
}

/** Truncate long strings with an ellipsis so the PR body stays readable. */
function truncate(text: string, max = 200): string {
    return text.length <= max ? text : text.slice(0, max - 1) + '…';
}

const cell = (text: string) => escapeCell(truncate(text));

/** A reviewer-facing quality note for one string: a reading-level flag and any
 *  glossary terms that should become symbolic `$term` references. */
function qualityCell(analysis: StringAnalysis | undefined): string {
    if (analysis === undefined) return '';
    const parts: string[] = [];
    if (analysis.complex)
        parts.push(
            `⚠ reading level${analysis.readingLevelNote ? `: ${analysis.readingLevelNote}` : ''}`,
        );
    if (analysis.literalTerms.length > 0)
        parts.push(
            `use ${analysis.literalTerms.map((t) => `$${t.id}`).join(', ')}`,
        );
    return parts.length > 0 ? escapeCell(truncate(parts.join('; '), 240)) : '✓';
}

const counted = (count: number, one: string, many: string) =>
    `${count} ${count === 1 ? one : many}`;

export function composeTitle(
    locale: string,
    edits: number,
    approved: number,
): string {
    const counts = [
        ...(edits > 0 ? [counted(edits, 'edit', 'edits')] : []),
        ...(approved > 0 ? [`${approved} approved`] : []),
    ];
    return `Localization edits for ${locale} (${counts.join(', ')})`;
}

export function composeBody({
    contributor,
    locale,
    description,
    edits,
    reviews,
    skipped,
}: {
    contributor: { uid: string; name: string | null; email: string | null };
    locale: string;
    description: string;
    edits: EditRow[];
    reviews: ReviewRow[];
    skipped: SkippedRow[];
}): string {
    const who =
        contributor.name ??
        contributor.email ??
        `user ${contributor.uid.slice(0, 8)}`;

    // Only show quality columns/summary when analysis succeeded (graceful
    // degrade: a failed analysis renders exactly the original table).
    const analyses = edits
        .map((r) => r.analysis)
        .filter((a): a is StringAnalysis => a !== undefined);
    const hasAnalysis = analyses.length > 0;
    const complexCount = analyses.filter((a) => a.complex).length;
    const literalCount = analyses.reduce(
        (n, a) => n + a.literalTerms.length,
        0,
    );

    const lines = [
        `## Submission`,
        ``,
        `**Contributor**: ${escapeCell(who)} (uid \`${contributor.uid}\`)`,
        `**Locale**: \`${locale}\``,
        `**Edits**: ${edits.length}`,
        `**Approved as written**: ${reviews.length}`,
        ``,
        `### Rationale`,
        ``,
        description.trim().length > 0
            ? description
                  .trim()
                  .split('\n')
                  .map((l) => `> ${l}`)
                  .join('\n')
            : `_(no rationale provided)_`,
        ``,
        ...(hasAnalysis
            ? [
                  `### Quality`,
                  ``,
                  `- Strings above ~6th-grade reading level: **${complexCount}**`,
                  `- Glossary terms that could be symbolic \`$term\` references: **${literalCount}**`,
                  ``,
              ]
            : []),
    ];
    let length = lines.join('\n').length;

    /** Add a table, dropping the rows that don't fit and saying how many. */
    function addTable(before: string[], rows: string[], after: string[]) {
        const frame = [...before, ...after].join('\n').length + 200;
        const kept: string[] = [];
        let used = length + frame;
        for (const row of rows) {
            if (used + row.length + 1 > MaxBodyLength) break;
            used += row.length + 1;
            kept.push(row);
        }
        const dropped = rows.length - kept.length;
        lines.push(
            ...before,
            ...kept,
            ...(dropped > 0
                ? [``, `_…and ${dropped} more, in the changed files._`]
                : []),
            ...after,
            ``,
        );
        length = used;
    }

    if (skipped.length > 0)
        addTable(
            [
                `### Left out`,
                ``,
                `This text changed after the contributor saw it, so these were not applied. Their edits are still saved on their device.`,
                ``,
                `| Key | What | Text |`,
                `|-----|------|------|`,
            ],
            skipped.map(
                (r) =>
                    `| \`${escapeCell(r.key)}\` | ${r.kind === 'edit' ? 'edit' : 'approval'} | ${cell(r.text)} |`,
            ),
            [],
        );

    if (edits.length > 0)
        addTable(
            [
                `### Edits`,
                ``,
                `| Key | Original English | Edited (\`${locale}\`) | Backtranslation to English |${hasAnalysis ? ' Quality |' : ''}`,
                `|-----|------------------|------------------------|----------------------------|${hasAnalysis ? '---------|' : ''}`,
            ],
            edits.map((r) => {
                const base = `| \`${escapeCell(r.key)}\` | ${cell(r.sourceEnglish)} | ${cell(r.edited)} | ${cell(r.backtranslation)} |`;
                return hasAnalysis
                    ? `${base} ${qualityCell(r.analysis)} |`
                    : base;
            }),
            [],
        );

    if (reviews.length > 0)
        addTable(
            [
                `### Approved as written`,
                ``,
                `The contributor read these machine translations and kept them. Only the \`$~\` mark is removed.`,
                ``,
                `<details>`,
                `<summary>${counted(reviews.length, 'string', 'strings')}</summary>`,
                ``,
                `| Key | Original English | Approved (\`${locale}\`) |`,
                `|-----|------------------|--------------------------|`,
            ],
            reviews.map(
                (r) =>
                    `| \`${escapeCell(r.key)}\` | ${cell(r.sourceEnglish)} | ${cell(r.text)} |`,
            ),
            [``, `</details>`],
        );

    lines.push(`_Generated by the localization workspace._`);
    return lines.join('\n');
}
