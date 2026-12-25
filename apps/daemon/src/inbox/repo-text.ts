import { visibleText } from '@10db/contracts';

const PLAIN_WORD = /^[\w@%+=:,./-]+$/;

/**
 * The one way a repo word reaches a card: a word that is plain is shown as is; anything else is quoted,
 * with quotes, backslashes and unsafe characters escaped, so the card shows what the text really holds.
 */
export function word(text: string): string {
  if (PLAIN_WORD.test(text)) return text;
  const body = text.replace(/[\\"]/g, (c) => `\\${c}`);
  return `"${visibleText(body)}"`;
}
