/**
 * Plain text has no italics. A translator told that `/like this/` names
 * something on screen applies that to every string it sees, including the text
 * literals in a program, where the slashes are shown as written (#1522). The
 * English is the oracle: a span is only removed from a translation whose
 * original had no slash at all, since `1/2`, `and/or` and a URL are real.
 */

/** A slash-delimited span: opened at the start or after a space or
 *  punctuation, closed before a space, punctuation, the end, or a letter of a
 *  script that puts no space after a name (`/テキスト/タブ`). Only the closing
 *  side allows those letters, or Chinese `他/她/它` would lose its slashes. */
const ItalicSpan =
    /(^|[\s\p{P}])\/([^\s/](?:[^/\n]*[^\s/])?)\/(?=$|[\s\p{P}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}])/gu;

/** The translation without slash spans English never had. */
export function withoutAddedItalics(
    original: string,
    translated: string,
): string {
    if (!translated.includes('/') || original.includes('/')) return translated;
    return translated.replace(ItalicSpan, '$1$2');
}
