import { diffLines } from './diff-lines.ts';

/** A line is cut to this many characters before a pattern is tested, so no pattern runs long on a minified line. */
const MAX_LINE_CHARS = 2000;

/**
 * The added and removed lines of a unified diff, without the marker, without each file's `---`/`+++` header and
 * without a trailing carriage return, each cut to `MAX_LINE_CHARS`; `cut` says some line was, so the file was not
 * read in full, and `hunk` says the patch had any hunk (a binary file or a `-diff` one has none). A header is the lines between `diff --git` and the first `@@`; inside a hunk every `+` or `-` line is
 * content, even one that starts `---`.
 */
export function changedLines(patch: string): { lines: string[]; cut: boolean; hunk: boolean } {
  const texts = diffLines(patch).map((line) => line.text);
  return {
    lines: texts.map((text) => text.slice(0, MAX_LINE_CHARS)),
    cut: texts.some((text) => text.length > MAX_LINE_CHARS),
    // Split on newlines alone: a multiline `^` also matches after a lone carriage return or U+2028 in a file's name.
    hunk: patch.split('\n').some((line) => line.startsWith('@@')),
  };
}
