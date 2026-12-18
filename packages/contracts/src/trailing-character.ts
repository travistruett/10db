/**
 * `text` without the run of `character` it ends in, in linear time: an end-anchored pattern tries
 * again from each character of every run.
 */
export function withoutTrailing(text: string, character: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === character) end -= 1;
  return text.slice(0, end);
}
