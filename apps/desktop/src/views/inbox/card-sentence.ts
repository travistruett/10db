import { briefOf, type InboxItemDto } from '@10db/contracts';

/** The longest sentence a card or its row shows; a longer one is cut at a word. */
const SENTENCE_MAX = 160;

/** What a card says in one sentence is compared without case, spacing or closing marks. */
function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s.!?:"'`]+/g, ' ')
    .trim();
}

/** The first sentence of a card's body: its first line up to the first full stop, cut at a word when long. */
function firstSentenceOf(body: string): string | null {
  const line = body
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+\.)\s+/, '').trim())
    .find((l) => l !== '');
  if (line === undefined) return null;
  const sentence = /^.+?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  if (sentence.length <= SENTENCE_MAX) return sentence;
  const cut = sentence.slice(0, SENTENCE_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40))}…`;
}

/**
 * The one sentence a card says about itself, for its row and under its title: the brief's `happened`, else the
 * body's first sentence. Null for a card with neither.
 */
export function cardSentence(item: Pick<InboxItemDto, 'body' | 'detail'>): string | null {
  return briefOf(item)?.happened ?? firstSentenceOf(item.body);
}

/** Whether the sentence only says the title again, which leaves it out of the card. */
export function repeatsTitle(sentence: string, title: string): boolean {
  const a = plain(sentence);
  const b = plain(title);
  return a === b || (b !== '' && a.startsWith(b)) || (a !== '' && b.startsWith(a));
}
