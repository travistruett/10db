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
  /** Whether it has a capital, a digit or a dot: only such a name is taken on a near miss. */
  readonly named: boolean;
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
const POSSESSIVE = /['’]s$/iu;

function tokens(text: string): Token[] {
  return [...text.matchAll(PIECE)].map(([, gap = '', word = '']) => {
    const lead = /^[^\p{L}\p{N}]*/u.exec(word)?.[0] ?? '';
    const rest = word.slice(lead.length);
    const punctuation = /[^\p{L}\p{N}]*$/u.exec(rest)?.[0] ?? '';
    const whole = rest.slice(0, rest.length - punctuation.length);
    const core = whole.replace(POSSESSIVE, '');
    return { text: word, gap, lead, core, tail: rest.slice(core.length) };
  });
}

/**
 * Whether these words can be one term: each has letters, and no clause, bracket, line or possessive ends
 * between them.
 */
const joins = (window: readonly Token[]): boolean =>
  window.every(
    (t, i) =>
      spellingKey(t.core) !== '' &&
      (i === 0 || (!OPENS.test(t.lead) && !t.gap.includes('\n'))) &&
      (i === window.length - 1 || (!ENDS_CLAUSE.test(t.text) && !POSSESSIVE.test(t.tail))),
  );

const digits = (key: string): string => key.replace(/\P{N}/gu, '');

/** Whether the word and the term differ only in whether the first letter is a capital. */
const sentenceCase = (word: string, term: string): boolean =>
  word !== term &&
  word.slice(1) === term.slice(1) &&
  word.charAt(0).toLowerCase() === term.charAt(0).toLowerCase();

/** The term these words are, or null; `nearMisses` also takes a long name with one letter wrong. */
function matching(
  window: readonly Token[],
  terms: readonly Term[],
  nearMisses: boolean,
): string | null {
  const key = window.map((t) => spellingKey(t.core)).join('');
  const exact = terms.find((t) => t.key === key);
  if (exact !== undefined) {
    const word = window.length === 1 ? window[0]?.core : undefined;
    // A capital that opens a sentence stays, and a plain word has no capitals to take from a lowercase one.
    const asSaid =
      word !== undefined &&
      (sentenceCase(word, exact.term) || (exact.plain && word.toLowerCase() === exact.term));
    return asSaid ? null : exact.term;
  }
  if (!nearMisses || key.length < NEAR_MIN) return null;
  // A term beside a short word is one edit from the pair, and taking the pair would lose the word.
  if (
    window.length > 1 &&
    (matching(window.slice(1), terms, nearMisses) !== null ||
      matching(window.slice(0, -1), terms, nearMisses) !== null)
  )
    return null;
  const near = terms.find(
    (t) =>
      t.named &&
      // Another number is another thing, not a misheard letter.
      digits(t.key) === digits(key) &&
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
 * one to three words is joined, and with `nearMisses` a long name with a single letter wrong is put right,
 * which can take a real word for a name ("delete" for "Deleted"). Everything else, spaces and line breaks
 * included, stays.
 */
export function spellWords(
  text: string,
  terms: readonly string[],
  { nearMisses }: { readonly nearMisses: boolean },
): string {
  const read = terms.flatMap((term): Term[] => {
    const key = spellingKey(term);
    const named = /[\p{Lu}\p{N}.]/u.test(term);
    // One letter is a word of anyone's.
    return key.length < 2 ? [] : [{ term, key, plain: /^[a-z]+$/.test(term), named }];
  });
  // A name's own spelling ("GitHub") wins over a folder's ("github"), whichever came first.
  const known = [...read.filter((t) => t.named), ...read.filter((t) => !t.named)];
  const words = tokens(text);
  let out = '';
  for (let i = 0; i < words.length;) {
    let taken = 1;
    let spelled = words[i]?.text ?? '';
    for (let size = Math.min(WINDOW, words.length - i); size > 0; size -= 1) {
      const window = words.slice(i, i + size);
      if (!joins(window)) continue;
      const term = matching(window, known, nearMisses);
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
