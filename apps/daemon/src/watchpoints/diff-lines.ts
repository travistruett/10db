/** One changed line of a unified diff, without its marker. */
export interface DiffLine {
  readonly sign: '+' | '-';
  readonly text: string;
  /** The line after it in the hunk is a context line or the hunk ended, so a run of added lines stops here. */
  readonly runEnd: boolean;
}

/**
 * The added and removed lines of one file's patch in order, hunk headers and the file header left out. `runEnd` marks
 * the last line of a block of consecutive changed lines. A change-sign line counts only inside a hunk, so a `---`
 * SQL comment that was removed is content, not a header.
 */
export function diffLines(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  let inHunk = false;
  const raws = patch.split('\n');
  raws.forEach((raw, i) => {
    if (raw.startsWith('diff --git ')) inHunk = false;
    else if (raw.startsWith('@@')) inHunk = true;
    else if (inHunk && (raw.startsWith('+') || raw.startsWith('-'))) {
      const next = raws[i + 1];
      out.push({
        sign: raw.startsWith('+') ? '+' : '-',
        text: raw.slice(1).replace(/\r$/, ''),
        runEnd: next === undefined || !(next.startsWith('+') || next.startsWith('-')),
      });
    }
  });
  return out;
}
