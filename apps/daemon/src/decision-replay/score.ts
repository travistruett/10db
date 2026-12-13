/**
 * What happened after a logged decision: an answer that proved right (nobody changed it), one that proved wrong
 * (the builder overrode it), or nothing recorded either way.
 */
export type Truth = { readonly right: string } | { readonly wrong: string } | null;

/**
 * Whether `answer` agrees with what happened, or null when that can't be told: an override of one of three or more
 * options says which answer was wrong, not which of the others was right.
 */
export function agrees(truth: Truth, answer: string, options: readonly string[]): boolean | null {
  if (truth === null) return null;
  if ('right' in truth) return answer === truth.right;
  if (answer === truth.wrong) return false;
  return options.length === 2 ? true : null;
}
