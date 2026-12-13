/**
 * Characters that can hide, reorder or add lines to text the builder reads: C0 and C1 controls, the
 * Unicode line and paragraph separators, zero-width and joiner characters, and bidi controls.
 */
const UNSAFE_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const PLAIN_WORD = /^[\w@%+=:,./-]+$/;

const showChar = (c: string): string => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`;

/** Repo-controlled text with every unsafe character shown as `\u{…}`. Used where the text is not a word. */
export const visible = (text: string): string => text.replace(UNSAFE_CHARS, showChar);

/**
 * The one way a repo word reaches a card: a word that is plain is shown as is; anything else is quoted,
 * with quotes, backslashes and unsafe characters escaped, so the card shows what the text really holds.
 */
export function word(text: string): string {
  if (PLAIN_WORD.test(text)) return text;
  const body = text.replace(/[\\"]/g, (c) => `\\${c}`).replace(UNSAFE_CHARS, showChar);
  return `"${body}"`;
}
