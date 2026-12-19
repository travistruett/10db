import { WHY_MAX, clipText, processOnly } from '@10db/contracts';
import { plainBody } from './issue-description';

/** What an issue's own words say, and nothing else: empty when it says nothing. */
export interface IssueText {
  /** The first sentence of the why section, cut to the why limit; empty when the issue has none. */
  readonly why: string;
  /** One entry per list item of the done-when section, or one for a prose section; none when it has none or can't be read with confidence. */
  readonly criteria: readonly string[];
  /** The body with Linear's own tags written as plain links. */
  readonly body: string;
}

const CRITERIA_LABELS = ['done when', 'acceptance criteria', 'definition of done'];
const WHY_LABELS = ['end-user value', 'why', 'problem'];
/** Bold labels that end an inline criterion or why when they follow it on the same line. */
const KNOWN_LABELS: ReadonlySet<string> = new Set([
  ...CRITERIA_LABELS,
  ...WHY_LABELS,
  'notes',
  'blockers',
  'blocked by',
  'dependencies',
  'context',
  'background',
  'scope',
  'out of scope',
]);

/** A label is a few words; a longer line never names a section. */
const LABEL_MAX = 80;
/** One criterion is cut here; a list longer than `CRITERIA_MAX` is not read as criteria. */
const CRITERION_MAX = 500;
const CRITERIA_MAX = 40;

// The attribute run is bounded so that a long run of `<issue ` with no closing `>` stays linear.
const TAG =
  /<(issue|pull-request|linear-image)(?=[\s/>])([^<>]{0,1000}?)(?:\/>|>(?:([^<>]{0,300})<\/\1>)?)/giu;
const ATTRIBUTE = /([a-z-]+)\s*=\s*"([^"]*)"/giu;

/** Linear's `<issue>`, `<pull-request>` and `<linear-image>` tags as `[label](link)`; a tag with no https link keeps its label. */
export function plainLinks(body: string): string {
  return body.replace(
    TAG,
    (_whole, _tag: string, attributes: string, inner: string | undefined) => {
      const found = new Map<string, string>();
      for (const [, name, value] of attributes.matchAll(ATTRIBUTE))
        if (name !== undefined && value !== undefined) found.set(name.toLowerCase(), value);
      const label =
        found.get('label') ?? found.get('alt') ?? found.get('title') ?? (inner ?? '').trim();
      const href = [found.get('href'), found.get('url'), found.get('src')].find(
        (value) => value?.startsWith('https://') === true,
      );
      if (href === undefined) return label;
      return `[${label === '' ? href : label}](${href})`;
    },
  );
}

const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/u;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(.*)$/u;

function normal(label: string): string {
  return label
    .toLowerCase()
    .replace(/[:*_\s]+$/gu, '')
    .replace(/^[*_\s]+/gu, '')
    .replace(/\s+/gu, ' ');
}

/** The name a label carries; empty when it is too long to be one. */
function nameOf(label: string): string {
  return label.length > LABEL_MAX ? '' : normal(label);
}

interface Opening {
  readonly name: string;
  /** Text on the label's own line, after a colon or dash. */
  readonly inline: string;
}

/** `# Title ##`: the title, or null when the line is not a heading. Every step is linear in the line. */
function headingOf(line: string): string | null {
  let at = 0;
  while (at < 3 && line[at] === ' ') at += 1;
  let hashes = 0;
  while (line[at + hashes] === '#') hashes += 1;
  if (hashes < 1 || hashes > 6) return null;
  const after = line[at + hashes];
  if (after !== ' ' && after !== '\t') return null;
  const start = at + hashes;
  let end = line.length;
  while (end > start && /\s/u.test(line[end - 1] ?? '')) end -= 1;
  while (end > start && line[end - 1] === '#') end -= 1;
  return line.slice(start, end).trim();
}

/** `text` up to the next known bold label on the same line; every step moves forward through the line. */
function untilNextLabel(text: string): string {
  let from = 0;
  for (;;) {
    const open = text.indexOf('**', from);
    if (open < 0) return text;
    const close = text.indexOf('**', open + 2);
    if (close < 0) return text;
    if (KNOWN_LABELS.has(nameOf(text.slice(open + 2, close)))) return text.slice(0, open);
    from = close + 2;
  }
}

/** `**Label** — text`, `**Label:** text` or `**Label** text`: bold at the start of a line is a label, whatever follows it. */
function boldLabelOf(line: string): { label: string; inline: string } | null {
  const text = line.trimStart();
  if (!text.startsWith('**')) return null;
  const close = text.indexOf('**', 2);
  if (close < 0) return null;
  const label = text.slice(2, close);
  if (label.trim() === '' || label.includes('*')) return null;
  let rest = text.slice(close + 2).trimStart();
  const separator = rest[0];
  const dashed = separator === ':' || separator === '—' || separator === '–' || separator === '-';
  if (dashed) rest = rest.slice(1);
  return { label: label.trim(), inline: untilNextLabel(rest).trim() };
}

/** The section a line opens, if it is a heading or a bold label. */
function opens(line: string): Opening | null {
  const heading = headingOf(line);
  if (heading !== null) return { name: nameOf(heading), inline: '' };
  const bold = boldLabelOf(line);
  return bold === null ? null : { name: nameOf(bold.label), inline: bold.inline };
}

/** The lines outside fenced code blocks, which never open a section or count as text. */
function unfenced(lines: readonly string[]): string[] {
  const kept: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const mark = /^\s{0,3}(```|~~~)/u.exec(line)?.[1] ?? null;
    if (fence === null) {
      if (mark === null) kept.push(line);
      else fence = mark;
    } else if (mark === fence) fence = null;
  }
  return kept;
}

interface Section {
  readonly inline: string;
  /** The lines under the label, up to the next heading or bold label. */
  readonly lines: readonly string[];
}

/** The sections named `names`, in order of appearance. */
function sectionsOf(lines: readonly string[], names: readonly string[]): Section[] {
  const found: Section[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const open = opens(lines[at] ?? '');
    if (open === null || !names.includes(open.name)) continue;
    const taken: string[] = [];
    for (let next = at + 1; next < lines.length; next += 1) {
      const line = lines[next] ?? '';
      if (opens(line) !== null) break;
      taken.push(line);
    }
    found.push({ inline: open.inline, lines: taken });
  }
  return found;
}

function squash(text: string): string {
  return text
    .replace(/\s+/gu, ' ')
    .replace(/^\[[ xX]\]\s*/u, '')
    .trim();
}

const blank = (line: string): boolean => line.trim() === '';

type Piece =
  | { readonly kind: 'item'; readonly indent: number; readonly text: string }
  | { readonly kind: 'text'; readonly indent: number; readonly text: string }
  /** A table row or a rule line: never a criterion, and the end of a list. */
  | { readonly kind: 'break' };

function pieceOf(line: string): Piece {
  if (RULE.test(line)) return { kind: 'break' };
  const item = LIST_ITEM.exec(line);
  if (item !== null) return { kind: 'item', indent: (item[1] ?? '').length, text: item[2] ?? '' };
  if (line.trimStart().startsWith('|')) return { kind: 'break' };
  return { kind: 'text', indent: line.length - line.trimStart().length, text: line.trim() };
}

/** The indentation of a list's top-level items, once its first item has set it. */
interface ListLevel {
  indent: number | null;
}

/**
 * What one block of lines says. A list is its top-level items, each with its indented lines and nested items
 * folded in, ending where prose follows it; prose alone is one criterion; prose and a list together, or a table,
 * are null: the block can't be read with confidence.
 */
function readBlock(block: readonly string[], level: ListLevel): string[] | null {
  const pieces = block.map(pieceOf);
  const first = pieces[0];
  if (first === undefined || first.kind === 'break') return null;
  if (first.kind === 'item') return itemsOf(pieces, level);
  const at = pieces.findIndex((piece) => piece.kind !== 'text');
  const lead = textOf(at < 0 ? pieces : pieces.slice(0, at));
  if (at < 0) return [lead];
  // A sentence ending in a colon introduces the list right under it: the items are the criteria.
  return lead.endsWith(':') && pieces[at]?.kind === 'item'
    ? itemsOf(pieces.slice(at), level)
    : null;
}

const textOf = (pieces: readonly Piece[]): string =>
  pieces.map((piece) => (piece.kind === 'text' ? piece.text : '')).join(' ');

/** The top-level items of a list block, each with its indented lines and nested items folded in. */
function itemsOf(pieces: readonly Piece[], level: ListLevel): string[] {
  // Each item is kept in pieces and joined once: building its text up line by line costs the square of its length.
  const items: string[][] = [];
  for (const piece of pieces) {
    if (piece.kind === 'break') break;
    if (piece.kind === 'item') level.indent ??= piece.indent;
    if (piece.kind === 'item' && (piece.indent <= (level.indent ?? 0) || items.length === 0)) {
      items.push([piece.text]);
      continue;
    }
    const parts = items.at(-1);
    if (parts === undefined) continue;
    // A nested item joins its parent after a colon with a space, else with a semicolon; a continuation line with a space.
    const afterColon = parts.at(-1)?.endsWith(':') === true;
    parts.push(piece.kind !== 'item' || afterColon ? ' ' : '; ', piece.text);
  }
  return items.map((parts) => parts.join(''));
}

/** The non-blank runs of lines, in order. */
function blocksOf(lines: readonly string[]): string[][] {
  const blocks: string[][] = [];
  let open = false;
  for (const line of lines) {
    if (blank(line)) open = false;
    else if (open) blocks.at(-1)?.push(line);
    else {
      blocks.push([line]);
      open = true;
    }
  }
  return blocks;
}

/**
 * The criteria a section gives, or null when it can't be read with confidence. An inline label takes its own
 * paragraph. Under a heading or a label alone, the first block is read: a list ends at the first blank line that
 * is not followed by another top-level item, and prose that is followed by anything else (a second paragraph, a
 * list, a table) makes the section unreadable.
 */
function criteriaOf(section: Section): string[] | null {
  const level: ListLevel = { indent: null };
  if (section.inline !== '') {
    const block = [section.inline];
    for (const line of section.lines) {
      if (blank(line)) break;
      block.push(line);
    }
    const read = readBlock(block, level);
    // A lone sentence that ends in a colon introduces the list after it, if there is one.
    if (read?.length === 1 && block.length === 1 && section.inline.trimEnd().endsWith(':'))
      return listAfter(blocksOf(section.lines), level);
    return read;
  }
  const [head, ...rest] = blocksOf(section.lines);
  if (head === undefined) return [];
  const read = readBlock(head, level);
  if (read === null) return null;
  if (pieceOf(head[0] ?? '').kind === 'text') {
    if (rest.length === 0) return read;
    return read.length === 1 &&
      head.every((line) => pieceOf(line).kind === 'text') &&
      (read[0] ?? '').endsWith(':')
      ? listAfter(rest, level)
      : null;
  }
  return [...read, ...looseItems(rest, level)];
}

/** The list that opens the first of `blocks`, with the blocks that continue it; null when `blocks` open with anything else. */
function listAfter(blocks: readonly string[][], level: ListLevel): string[] | null {
  const [first, ...rest] = blocks;
  if (first === undefined || pieceOf(first[0] ?? '').kind !== 'item') return null;
  const read = readBlock(first, level);
  return read === null ? null : [...read, ...looseItems(rest, level)];
}

/** A loose list: each following block that opens with another top-level item continues it. */
function looseItems(blocks: readonly string[][], level: ListLevel): string[] {
  const all: string[] = [];
  for (const block of blocks) {
    const next = pieceOf(block[0] ?? '');
    if (next.kind !== 'item' || next.indent > (level.indent ?? 0)) break;
    const more = readBlock(block, level);
    if (more === null) break;
    all.push(...more);
  }
  return all;
}

function cleaned(items: readonly string[]): string[] {
  return items
    .map((item) => clipText(squash(item), CRITERION_MAX))
    .filter((item) => item !== '' && !processOnly(item));
}

/** The criteria of the first section that has any content; an unreadable one gives none. */
function criteriaFrom(lines: readonly string[]): string[] {
  for (const section of sectionsOf(lines, CRITERIA_LABELS)) {
    const read = criteriaOf(section);
    if (read === null) return [];
    if (read.length === 0) continue;
    if (read.length > CRITERIA_MAX) return [];
    return cleaned(read);
  }
  return [];
}

/** Words that end in a full stop without ending a sentence. */
const ABBREVIATIONS = ['e.g.', 'i.e.', 'etc.', 'vs.', 'approx.'];

function firstSentence(text: string): string {
  for (const end of text.matchAll(/[.!?]\s+/gu)) {
    const before = text.slice(Math.max(0, end.index - 6), end.index + 1).toLowerCase();
    if (ABBREVIATIONS.some((abbreviation) => before.endsWith(abbreviation))) continue;
    return text.slice(0, end.index + 1);
  }
  return text;
}

function whyFrom(lines: readonly string[]): string {
  for (const section of sectionsOf(lines, WHY_LABELS)) {
    const text = squash(
      [section.inline, ...section.lines].join(' ').replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+/u, ''),
    );
    if (text !== '') return clipText(firstSentence(text), WHY_MAX);
  }
  return '';
}

/**
 * The why and the criteria an issue's own words give. A section is a heading or a bold label at the start of a line named
 * Done when, Acceptance criteria or Definition of done (criteria) or End-user value, Why or Problem (why); it runs
 * to the next heading or bold label. Nothing is made up: an issue with neither section, or a done-when that is a
 * table or prose mixed with a list, yields none, so the form asks.
 */
export function readIssueText(description: string | null): IssueText {
  const body = plainLinks(plainBody(description ?? ''));
  const lines = unfenced(body.split(/\r?\n/u));
  return { why: whyFrom(lines), criteria: criteriaFrom(lines), body };
}
