/** What closes each text literal, for skipping over one inside an example.
 *  Mirrors `TextCloseByTextOpen` in the client's Tokenizer. */
const TextCloses: Record<string, string> = {
    '"': '"',
    '“': '”',
    '„': '“',
    "'": "'",
    '‘': '’',
    '‹': '›',
    '«': '»',
    '「': '」',
    '『': '』',
    '`': '`',
};

/** An example in another programming language, which has several `\` of its own. */
const ExternalExample = /^\\[a-z]+\|[^\\]*(?:\\[a-z]+\|[^\\]*)*\\/;

type Frame = { close: string; kind: 'code' | 'doc' | 'text' };

/**
 * Split markup at its blank lines, but never inside a `\…\` example, where a
 * blank line is part of the program. A second copy of `splitDocParagraphs` in
 * the client's `protect.ts`, since `functions/` can't import from `src/`;
 * `overrideKey.test.ts` there runs both over the shipped text.
 */
export function splitParagraphs(text: string): string[] {
    const paragraphs: string[] = [];
    const stack: Frame[] = [];
    let current = '';
    for (let index = 0; index < text.length; index++) {
        const c = text.charAt(index);
        const top = stack[stack.length - 1];
        if (top === undefined) {
            const gap = /^\n{2,}/.exec(text.slice(index, index + 8));
            if (gap !== null) {
                paragraphs.push(current);
                current = '';
                while (text.charAt(index + 1) === '\n') index++;
                continue;
            }
            if (c === '\\') {
                const external = ExternalExample.exec(text.slice(index));
                if (external !== null) {
                    current += external[0];
                    index += external[0].length - 1;
                    continue;
                }
                stack.push({ kind: 'code', close: '\\' });
            }
        } else if (c === top.close) stack.pop();
        else if (c === '\\') stack.push({ kind: 'code', close: '\\' });
        else if (top.kind === 'code') {
            const close = TextCloses[c];
            if (c === '¶') stack.push({ kind: 'doc', close: '¶' });
            else if (close !== undefined) stack.push({ kind: 'text', close });
        }
        current += c;
    }
    paragraphs.push(current);
    return paragraphs.map((p) => p.trim()).filter((p) => p.length > 0);
}
