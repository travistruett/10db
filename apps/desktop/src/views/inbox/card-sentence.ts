import { briefOf, type InboxItemDto } from '@10db/contracts';

/** The longest sentence a card or its row shows; a longer one is cut at a word. */
const SENTENCE_MAX = 160;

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

/** A card's body without the sentence the card already says above it, whether it opens the body or is a line of it. */
export function bodyAfter(sentence: string | null, body: string): string {
  if (sentence === null) return body.trim();
  if (body.startsWith(sentence)) return body.slice(sentence.length).trim();
  return body
    .split('\n')
    .filter((line) => line.trim() !== sentence)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The words of four letters or more (and the short ones that flip a meaning), case-folded, with a path or a dotted name as one word. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/^[^\p{L}\p{N}/.~]+|[^\p{L}\p{N}/]+$/gu, ''))
    .filter((word) => word.length >= 4 || SHORT_WORDS.has(word));
}

/** Short words that flip what a sentence means, so a sentence differing only in them is kept. */
const SHORT_WORDS: ReadonlySet<string> = new Set(['not', 'no', 'all', 'rm']);

/** The share of a sentence's words that the title already holds, at or past which it is a repeat. */
const REPEAT_SHARE = 0.6;

/**
 * Whether the title already says the sentence, which leaves it out of the card and the row: most of its words are
 * there, or the path it is about is. The body in Details still holds it.
 */
export function repeatsTitle(sentence: string, title: string): boolean {
  const words = wordsOf(sentence);
  if (words.length === 0) return false;
  const known = new Set(wordsOf(title));
  if (words.some((word) => word.startsWith('/') && known.has(word))) return true;
  return words.filter((word) => known.has(word)).length / words.length >= REPEAT_SHARE;
}
