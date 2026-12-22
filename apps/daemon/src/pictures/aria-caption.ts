import { scanOutbound } from '../stakeholders';
import { liveLinePair } from './live-text';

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

/** The declared-live texts of each shot, whose words are data, not a change. */
export interface LiveTexts {
  readonly before: readonly string[];
  readonly after: readonly string[];
}

const NO_LIVE: LiveTexts = { before: [], after: [] };
/** Roles whose whole subtree is live. */
const LIVE_ROLES = new Set(['timer', 'marquee']);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A pattern for each text, longest first, matching it whole at word edges (a text edge that is not a word character needs none). */
function strippers(texts: readonly string[]): RegExp[] {
  return [...texts]
    .sort((a, b) => b.length - a.length)
    .map((t) => {
      const head = /^\w/.test(t) ? '(?<!\\w)' : '';
      const tail = /\w$/.test(t) ? '(?!\\w)' : '';
      return new RegExp(`${head}${escaped(t).replace(/\s+/g, '\\s+')}${tail}`, 'g');
    });
}

/** The shortest declared text cut from inside a line: a short or all-digit text would cut a count's digit out of "Save 5". */
const MIN_CUT_CHARS = 4;
/** The longest declared text ever cut: a page could declare a whole sentence of its own change live. */
const MAX_CUT_CHARS = 60;

/** Declared texts, trimmed and distinct, split into those cut wherever they appear and those cut only as a line's whole name. */
function declaredCuts(texts: readonly string[]): { anywhere: string[]; whole: Set<string> } {
  const distinct = [
    ...new Set(texts.map((t) => t.trim()).filter((t) => t !== '' && t.length <= MAX_CUT_CHARS)),
  ];
  const anywhere = distinct.filter((t) => t.length >= MIN_CUT_CHARS && /\D/.test(t));
  return { anywhere, whole: new Set(distinct.filter((t) => !anywhere.includes(t))) };
}

/** A line with the declared texts cut from its accessible name and text, the name's spaces closed up. */
function strippedLine(line: string, cuts: readonly RegExp[], whole: ReadonlySet<string>): string {
  if (cuts.length === 0 && whole.size === 0) return line;
  let out = line;
  if (whole.size > 0) {
    const item = itemOf(line);
    if (whole.has(item.label))
      out = out.replace(/"(?:[^"\\]|\\.)*"|:\s*[^:]*$/, (m) => (m.startsWith('"') ? '""' : ':'));
  }
  for (const cut of cuts) out = out.replace(cut, '');
  return out
    .replace(/"((?:[^"\\]|\\.)*)"/g, (_, name: string) => `"${name.replace(/\s+/g, ' ').trim()}"`)
    .replace(/(\S)\s{2,}/g, '$1 ');
}

/**
 * A snapshot's lines, trimmed, with the declared texts cut from each and the lines under a `timer` or `marquee`
 * line dropped (the indent says what is under it).
 */
function linesOf(snapshot: string, declared: readonly string[]): string[] {
  const { anywhere, whole } = declaredCuts(declared);
  const cuts = strippers(anywhere);
  const lines: string[] = [];
  let liveIndent = -1;
  for (const raw of snapshot.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    const indent = raw.length - raw.trimStart().length;
    if (liveIndent >= 0) {
      if (indent > liveIndent) continue;
      liveIndent = -1;
    }
    if (LIVE_ROLES.has(itemOf(line).role)) liveIndent = indent;
    const kept = strippedLine(line, cuts, whole).trim();
    if (kept !== '') lines.push(kept);
  }
  return lines;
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

/** Roles whose own name reads as code, in a reader's words. */
const ROLE_WORDS: Readonly<Record<string, string>> = {
  columnheader: 'Column',
  rowheader: 'Row heading',
  gridcell: 'Cell',
  listitem: 'Item',
  menuitem: 'Menu item',
  textbox: 'Field',
};

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);
const described = (item: Item): string =>
  `${ROLE_WORDS[item.role] ?? capital(item.role)} ${item.label}`.trim();

/** A change in words, and the role of the line that changed. */
interface Change {
  readonly role: string;
  readonly words: string;
}

/** The words for one hunk: a changed line is "X is now Y", an added one "New: X", a removed one "Removed: X". */
function changesOf(hunk: Hunk): Change[] {
  const removed = [...hunk.removed];
  const changes: Change[] = [];
  const say = ({ role }: Item, words: string): void => {
    changes.push({ role, words });
  };
  for (const [index, added] of hunk.added.entries()) {
    const at = removed.findIndex((r) => r.role === added.role);
    const match = at < 0 ? undefined : removed.splice(at, 1)[0];
    if (match === undefined) {
      // A named section and its heading often describe the same addition.
      const next = hunk.added[index + 1];
      if (added.role === 'region' && next?.role === 'heading' && next.label === added.label)
        continue;
      if (added.label !== '') say(added, `New: ${described(added)}`);
    } else if (match.label !== added.label)
      say(added, `${described(match)} is now ${added.label === '' ? 'empty' : added.label}`);
    else if (match.value !== added.value)
      say(added, `${described(added)} is now ${added.value === '' ? 'empty' : added.value}`);
    else if (added.label !== '') say(added, `${described(added)} changed`);
  }
  for (const gone of removed) if (gone.label !== '') say(gone, `Removed: ${described(gone)}`);
  return changes;
}

/** A hunk without its live pairs: a removed line and an added line that differ only in live words are no change. */
function withoutLivePairs(hunk: Hunk): Hunk {
  return {
    removed: hunk.removed.filter((r) => !hunk.added.some((a) => liveLinePair(r.text, a.text))),
    added: hunk.added.filter((a) => !hunk.removed.some((r) => liveLinePair(r.text, a.text))),
  };
}

/**
 * The worded changes between two aria snapshots, first to last; empty when only structure or nothing changed.
 * `live` names each shot's declared-live texts: they are cut from both snapshots (the union, so a text that
 * changed cannot make an unchanged line elsewhere differ) and live lines changing alike are not a change.
 */
export function ariaWords(before: string, after: string, live: LiveTexts = NO_LIVE): string[] {
  return ariaChanges(before, after, live).map((c) => c.words);
}

function ariaChanges(before: string, after: string, live: LiveTexts): Change[] {
  const declared = [...live.before, ...live.after];
  return hunksOf(linesOf(before, declared), linesOf(after, declared))
    .map(withoutLivePairs)
    .flatMap(changesOf);
}

/**
 * The caption for what changed between two aria snapshots: the first one or two changes, at most
 * `MAX_CAPTION_CHARS` characters. Null when no change can be worded, or when the outbound scan flags the words.
 */
export function ariaCaption(
  before: string,
  after: string,
  live: LiveTexts = NO_LIVE,
): string | null {
  const all = ariaChanges(before, after, live);
  // A row is named by all its cells, so it changes with any of them: the cells say it better.
  const cells = all.filter((c) => c.role !== 'row');
  const changes = (cells.length > 0 ? cells : all).slice(0, MAX_CHANGES).map((c) => c.words);
  const words = changes.join('; ');
  if (words === '') return null;
  // Scanned whole, before any cut: a secret split by the cut would no longer match its pattern.
  if (scanOutbound(words).length > 0) return null;
  if (words.length <= MAX_CAPTION_CHARS) return words;
  // Prefer one complete change to a second cut in the middle of a sentence.
  const first = changes[0];
  if (first !== undefined && first.length <= MAX_CAPTION_CHARS) return first;
  return `${words.slice(0, MAX_CAPTION_CHARS - 1)}…`;
}
