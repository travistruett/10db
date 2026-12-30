/** A capital after the first letter, a digit or an inner dot, in a word that has a letter. */
const isName = (word: string): boolean => /\p{L}/u.test(word) && /.\p{Lu}|\p{N}|.\../u.test(word);

/** In capitals throughout, which in a title may be emphasis. */
const isShouted = (word: string): boolean => /\p{Lu}/u.test(word) && !/\p{Ll}/u.test(word);

/** The words of task titles that are spelled as names are: paths and ordinary words are left out. */
export function titleNames(titles: readonly string[]): string[] {
  const words = titles
    .flatMap((title) => title.split(/\s+/))
    .map((word) =>
      word.replace(/^[^\p{L}\p{N}.]+|[^\p{L}\p{N}+#]+$/gu, '').replace(/['’]s$/iu, ''),
    );
  const written = new Set(words);
  return words.filter(
    (word) =>
      !word.includes('/') && isName(word) && !(isShouted(word) && written.has(word.toLowerCase())),
  );
}
