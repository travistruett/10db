/**
 * Which follow-ups a rerun of a complete_step call has already filed. A session that reuses an opId
 * writes its follow-ups afresh, without the first session's text, so the same finding comes back in
 * other words. A follow-up is the same one when its title equals an earlier one, or when its words
 * overlap an earlier one's enough that two sessions writing about different findings would not.
 */

export interface FollowUpText {
  readonly title: string;
  readonly description: string;
}

/** The share of words two titles must have in common (Dice) to be one finding. */
export const SAME_TITLE_SIMILARITY = 0.6;
/** The share two whole texts, title and description, must have in common to be one finding. */
export const SAME_TEXT_SIMILARITY = 0.5;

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

/** How alike two follow-ups read, from 0 to 1: the better of their titles' and their whole texts' overlap. */
export function followUpSimilarity(a: FollowUpText, b: FollowUpText): number {
  const titles = dice(wordsOf(a.title), wordsOf(b.title));
  const texts = dice(
    wordsOf(`${a.title} ${a.description}`),
    wordsOf(`${b.title} ${b.description}`),
  );
  return Math.max(
    titles >= SAME_TITLE_SIMILARITY ? titles : 0,
    texts >= SAME_TEXT_SIMILARITY ? texts : 0,
  );
}

/**
 * For each of `inputs`, the index of the earlier follow-up it repeats, or -1 when it is new. Each earlier
 * follow-up is matched at most once. Equal titles match first, in order; the rest match the most alike
 * earlier follow-up that is still free.
 */
export function matchEarlierFollowUps(
  inputs: readonly FollowUpText[],
  earlier: readonly FollowUpText[],
): number[] {
  const taken = new Set<number>();
  const matches = inputs.map((input) => {
    const at = earlier.findIndex((e, i) => !taken.has(i) && e.title === input.title);
    if (at !== -1) taken.add(at);
    return at;
  });
  inputs.forEach((input, n) => {
    if (matches[n] !== -1) return;
    let best = -1;
    let bestScore = 0;
    earlier.forEach((e, i) => {
      if (taken.has(i)) return;
      const score = followUpSimilarity(input, e);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    });
    if (best !== -1) taken.add(best);
    matches[n] = best;
  });
  return matches;
}
