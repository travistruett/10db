import { scanOutbound } from '../stakeholders';

// What changed between two aria snapshots of a page, in words: the snapshots are diffed line by line and the
// first one or two changed lines become a caption ("Button New is now Create Invoice", "New: Heading Billing").
// The caption is page text that leaves the Mac, so one the outbound scan flags is dropped.

/** The longest caption, in characters. */
export const MAX_CAPTION_CHARS = 120;
/** How many changes a caption words. */
const MAX_CHANGES = 2;
/** The longest span of lines diffed line for line; past it, changed lines are paired in order. */
const MAX_DIFF_CELLS = 4_000_000;

/** One line of a snapshot: `- button "New" [disabled]` or `- paragraph: Some text`. */
interface Item {
  readonly role: string;
  /** The quoted name, or the text after a colon; empty for a line that only structures (`- list:`). */
  readonly label: string;
  /** What follows a colon after a quoted name (a field's value); empty for none. */
  readonly value: string;
  /** The line without its indent, which says whether anything about it changed. */
  readonly text: string;
}

const ITEM = /^-\s+([\w-]+)(?:\s+"((?:[^"\\]|\\.)*)")?(.*)$/;

function itemOf(line: string): Item {
  const text = line.trim();
  const match = ITEM.exec(text);
  if (match === null) return { role: 'text', label: text.replace(/^-\s*/, ''), value: '', text };
  const [, role = 'text', name, rest = ''] = match;
  const colon = /^[^:]*:\s*(.*)$/.exec(rest);
  const unquoted = (value: string): string => value.replace(/\\(.)/g, '$1').trim();
  return {
    role,
    label: unquoted(name ?? colon?.[1] ?? ''),
    value: name === undefined ? '' : unquoted(colon?.[1] ?? ''),
    text,
  };
}

const linesOf = (snapshot: string): string[] =>
  snapshot
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');

/** Whether the two snapshots differ in any line (indent and blank lines do not count). */
export function ariaChanged(before: string, after: string): boolean {
  const a = linesOf(before);
  const b = linesOf(after);
  return a.length !== b.length || a.some((line, i) => line !== b[i]);
}

/** A run of removed lines and the added lines that replace them. */
interface Hunk {
  readonly removed: Item[];
  readonly added: Item[];
}

/** The hunks between two lists of lines, first to last: a longest common subsequence, or, past a size, the lines in order. */
function hunksOf(a: readonly string[], b: readonly string[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  if (x.length === 0 && y.length === 0) return [];
  if (x.length * y.length > MAX_DIFF_CELLS)
    return [{ removed: x.map(itemOf), added: y.map(itemOf) }];
  const width = y.length + 1;
  const lcs = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i -= 1)
    for (let j = y.length - 1; j >= 0; j -= 1)
      lcs[i * width + j] =
        x[i] === y[j]
          ? (lcs[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * width + j] ?? 0, lcs[i * width + j + 1] ?? 0);
  const hunks: Hunk[] = [];
  let open: { removed: Item[]; added: Item[] } | null = null;
  const close = (): void => {
    if (open !== null) hunks.push(open);
    open = null;
  };
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    const xi = x[i];
    const yj = y[j];
    if (xi !== undefined && xi === yj) {
      close();
      i += 1;
      j += 1;
    } else if (
      yj === undefined ||
      (xi !== undefined && (lcs[(i + 1) * width + j] ?? 0) >= (lcs[i * width + j + 1] ?? 0))
    ) {
      open ??= { removed: [], added: [] };
      if (xi !== undefined) open.removed.push(itemOf(xi));
      i += 1;
    } else {
      open ??= { removed: [], added: [] };
      open.added.push(itemOf(yj));
      j += 1;
    }
  }
  close();
  return hunks;
}

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);
const described = (item: Item): string => `${capital(item.role)} ${item.label}`.trim();

/** The words for one hunk: a changed line is "X is now Y", an added one "New: X", a removed one "Removed: X". */
function wordsOf(hunk: Hunk): string[] {
  const removed = [...hunk.removed];
  const words: string[] = [];
  for (const added of hunk.added) {
    const at = removed.findIndex((r) => r.role === added.role);
    const match = at < 0 ? undefined : removed.splice(at, 1)[0];
    if (match === undefined) {
      if (added.label !== '') words.push(`New: ${described(added)}`);
    } else if (match.label !== added.label)
      words.push(`${described(match)} is now ${added.label === '' ? 'empty' : added.label}`);
    else if (match.value !== added.value)
      words.push(`${described(added)} is now ${added.value === '' ? 'empty' : added.value}`);
    else if (added.label !== '') words.push(`${described(added)} changed`);
  }
  for (const gone of removed) if (gone.label !== '') words.push(`Removed: ${described(gone)}`);
  return words;
}

/**
 * The caption for what changed between two aria snapshots: the first one or two changes, at most
 * `MAX_CAPTION_CHARS` characters. Null when the text did not change, when only structure did, or when
 * the outbound scan flags the words.
 */
export function ariaCaption(before: string, after: string): string | null {
  const words = hunksOf(linesOf(before), linesOf(after))
    .flatMap(wordsOf)
    .slice(0, MAX_CHANGES)
    .join('; ');
  if (words === '') return null;
  // Scanned whole, before any cut: a secret split by the cut would no longer match its pattern.
  if (scanOutbound(words).length > 0) return null;
  return words.length > MAX_CAPTION_CHARS ? `${words.slice(0, MAX_CAPTION_CHARS - 1)}…` : words;
}
