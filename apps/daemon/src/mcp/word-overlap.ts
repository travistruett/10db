/**
 * How much two texts' words overlap, which proposal and not-now matching read to tell a repeat from a new
 * one. A pure function with no model call.
 */

const FILLER_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'does',
  'do',
  'for',
  'from',
  'has',
  'have',
  'in',
  'is',
  'it',
  'its',
  'not',
  'of',
  'on',
  'or',
  'so',
  'than',
  'that',
  'the',
  'then',
  'this',
  'to',
  'under',
  'was',
  'when',
  'which',
  'with',
]);

const SUFFIXES = ['ing', 'ed', 'es', 's', 'e'] as const;

function stem(word: string): string {
  for (const suffix of SUFFIXES) {
    if (word.length > suffix.length + 2 && word.endsWith(suffix))
      return word.slice(0, -suffix.length);
  }
  return word;
}

function wordsOf(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !FILLER_WORDS.has(w))
    .map(stem);
  return new Set(words);
}

function dice(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

/** How much two texts' words overlap, from 0 to 1, with filler words dropped and endings stemmed. */
export function wordOverlap(a: string, b: string): number {
  return dice(wordsOf(a), wordsOf(b));
}
