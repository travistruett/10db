import { editDistance } from './edit-distance';

/** The most words that are read as one term split apart. */
const WINDOW = 3;
/** A term shorter than this, reduced, is only taken on an exact match. */
const NEAR_MIN = 6;

/** What two spellings share: their lowercase letters and digits. */
export const spellingKey = (text: string): string =>
  text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

interface Term {
  readonly term: string;
  readonly key: string;
  /** A plain lowercase word, which has no spelling of its own to restore. */
  readonly plain: boolean;
}

interface Token {
  readonly text: string;
  /** The space before it. */
  readonly gap: string;
  readonly lead: string;
  readonly core: string;
  readonly tail: string;
}

const PIECE = /(\s*)(\S+)/g;
const ENDS_CLAUSE = /[.,;:?!][^\p{L}\p{N}]*$/u;
const OPENS = /^[([{"'“‘]/u;

function tokens(text: string): Token[] {
  return [...text.matchAll(PIECE)].map(([, gap = '', word = '']) => {
    const lead = /^[^\p{L}\p{N}]*/u.exec(word)?.[0] ?? '';
    const rest = word.slice(lead.length);
    const tail = /[^\p{L}\p{N}]*$/u.exec(rest)?.[0] ?? '';
    return { text: word, gap, lead, core: rest.slice(0, rest.length - tail.length), tail };
  });
}

/** Whether these words can be one term: each has letters, and no clause, bracket or line ends between them. */
const joins = (window: readonly Token[]): boolean =>
  window.every(
    (t, i) =>
      spellingKey(t.core) !== '' &&
      (i === 0 || (!OPENS.test(t.lead) && !t.gap.includes('\n'))) &&
      (i === window.length - 1 || !ENDS_CLAUSE.test(t.text)),
  );

/** The term these words are, or null. */
function matching(window: readonly Token[], terms: readonly Term[]): string | null {
  const key = window.map((t) => spellingKey(t.core)).join('');
  const exact = terms.find((t) => t.key === key);
  if (exact !== undefined) {
    // "Gate" opening a sentence keeps its capital.
    const [only] = window;
    const caseOnly = window.length === 1 && only?.core.toLowerCase() === exact.term;
    return exact.plain && caseOnly ? null : exact.term;
  }
  if (key.length < NEAR_MIN) return null;
  // A term beside a short word is one edit from the pair, and taking the pair would lose the word.
  if (
    window.length > 1 &&
    (matching(window.slice(1), terms) !== null || matching(window.slice(0, -1), terms) !== null)
  )
    return null;
  const near = terms.find(
    (t) =>
      !t.plain &&
      t.key.length >= NEAR_MIN &&
      t.key.startsWith(key.charAt(0)) &&
      Math.abs(t.key.length - key.length) <= 1 &&
      editDistance(t.key.split(''), key.split('')) <= 1,
  );
  return near?.term ?? null;
}

/** The term with the punctuation around the words it replaces, less any the term brings itself. */
function around(term: string, lead: string, tail: string): string {
  const own = /^[^\p{L}\p{N}]*/u.exec(term)?.[0] ?? '';
  const after = /[^\p{L}\p{N}]*$/u.exec(term)?.[0] ?? '';
  const before = own !== '' && lead.endsWith(own) ? lead.slice(0, -own.length) : lead;
  const behind = after !== '' && tail.startsWith(after) ? tail.slice(after.length) : tail;
  return `${before}${term}${behind}`;
}

/**
 * `text` with the project's terms spelled as `terms` spells them, the most useful first: a term said as
 * one to three words is joined, and a long one with a single letter wrong is put right. Everything else,
 * spaces and line breaks included, stays.
 */
export function spellWords(text: string, terms: readonly string[]): string {
  const known = terms.flatMap((term): Term[] => {
    const key = spellingKey(term);
    // One letter is a word of anyone's.
    return key.length < 2 ? [] : [{ term, key, plain: /^[a-z]+$/.test(term) }];
  });
  const words = tokens(text);
  let out = '';
  for (let i = 0; i < words.length;) {
    let taken = 1;
    let spelled = words[i]?.text ?? '';
    for (let size = Math.min(WINDOW, words.length - i); size > 0; size -= 1) {
      const window = words.slice(i, i + size);
      if (!joins(window)) continue;
      const term = matching(window, known);
      if (term === null) continue;
      spelled = around(term, window[0]?.lead ?? '', window.at(-1)?.tail ?? '');
      taken = size;
      break;
    }
    out += `${words[i]?.gap ?? ''}${spelled}`;
    i += taken;
  }
  return out + (/\s*$/.exec(text)?.[0] ?? '');
}
