import { visibleLine } from '@10db/contracts';

/** The longest title a card 10db writes carries. */
export const CARD_TITLE_LIMIT = 70;
/** The longest one-sentence summary a card that asks carries. */
export const CARD_SENTENCE_LIMIT = 140;

/** `text` cut to `room` characters at the end of a word, with an ellipsis; a cut inside a word only when the first word is longer than half the room. */
export function clipAtWord(text: string, room: number): string {
  if (text.length <= room) return text;
  const head = text.slice(0, Math.max(0, room - 1));
  const whole = /\s/.test(text.charAt(room - 1)) ? head : head.replace(/\s+\S*$/, '');
  return `${(whole.length >= room / 2 ? whole : head).trimEnd()}…`;
}

/**
 * A title as one visible line cut to `CARD_TITLE_LIMIT`: a line break or a hidden character (a bidi override)
 * in it is shown as text, so it can't add a line or reorder what is around it. A question an agent wrote is
 * cut the same way, never reworded.
 */
export const fitTitle = (title: string): string => clipAtWord(visibleLine(title), CARD_TITLE_LIMIT);

/** Where a clause ends inside a sentence: a colon, semicolon, comma or dash, then a space. */
const CLAUSE_END = /(?:[:;,]| [—–-]) /g;
/** The shortest lead a cut sentence keeps: a few words. */
const SHORTEST_CLAUSE = 16;
/** Words a sentence cut at a word must not end on, since they lead into what was cut. */
const DANGLING =
  /(?:\s+(?:a|an|the|of|to|in|on|at|for|and|or|but|with|by|from|as|is|are|was|were|it|its|this|that|which|than|then))+$/i;

/**
 * A card's one sentence, at most `CARD_SENTENCE_LIMIT` characters, never ending in an ellipsis: a longer one ends
 * where its last clause that fits ends ("A review found a blocker: <the finding>" keeps "A review found a
 * blocker."), else at its last whole word. A writer keeps unbounded text (a title, an error, a path) out of its
 * sentence; this is the guard for one that did not.
 */
export function fitSentence(sentence: string): string {
  const text = sentence.trim();
  if (text.length <= CARD_SENTENCE_LIMIT) return text;
  // Room for the full stop that ends it.
  const room = text.slice(0, CARD_SENTENCE_LIMIT - 1);
  const clause = [...room.matchAll(CLAUSE_END)]
    .map((m) => m.index)
    .findLast((at) => at >= SHORTEST_CLAUSE);
  const word = room.lastIndexOf(' ');
  const kept =
    clause !== undefined
      ? room.slice(0, clause)
      : word >= SHORTEST_CLAUSE
        ? room.slice(0, word).replace(DANGLING, '')
        : room;
  return `${kept.replace(/[\s.,;:—–-]+$/, '')}.`;
}

/** A path as a title may hold it: its last two parts. The card's body holds the whole path. */
export function lastParts(path: string, parts = 2): string {
  const named = path.split(/[\\/]/).filter((part) => part !== '');
  return named.slice(-parts).join('/');
}

/** The first sentence of a text, or its first line when none ends in a full stop. */
export function firstSentence(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
  return /^.+?[.!?](?=\s|$)/.exec(line.trim())?.[0] ?? line.trim();
}

/** How long something lasted, in a sentence: "40 minutes", "3 hours", "2 days". */
export function spanWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
  return `${String(Math.round(hours / 24))} days`;
}

/** The longest a project's or task's name runs inside a title or sentence. */
const NAME_ROOM = 24;

/** A name a builder or an agent wrote, as one visible line short enough to sit inside a sentence. */
export const nameIn = (name: string, room = NAME_ROOM): string =>
  clipAtWord(visibleLine(name), room);
