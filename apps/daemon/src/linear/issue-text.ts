import { WHY_MAX, clipText } from '@10db/contracts';

/** What an issue's own words say, and nothing else: empty when it says nothing. */
export interface IssueText {
  /** The first sentence of the why section, cut to the why limit; empty when the issue has none. */
  readonly why: string;
  /** One entry per list item of the done-when section, or one for a prose section; none when it has none. */
  readonly criteria: readonly string[];
  /** The body with Linear's own tags written as plain links. */
  readonly body: string;
}

const CRITERIA_LABELS = ['done when', 'acceptance criteria', 'definition of done'];
const WHY_LABELS = ['end-user value', 'why', 'problem'];

const TAG = /<(issue|pull-request|linear-image)\b([^>]*?)\/?>(?:\s*<\/\1>)?/giu;
const ATTRIBUTE = /([a-z-]+)\s*=\s*"([^"]*)"/giu;

/** Linear's `<issue>`, `<pull-request>` and `<linear-image>` tags as `[label](link)`; a tag with no https link keeps its label. */
export function plainLinks(body: string): string {
  return body.replace(TAG, (_whole, _tag: string, attributes: string) => {
    const found = new Map<string, string>();
    for (const [, name, value] of attributes.matchAll(ATTRIBUTE))
      if (name !== undefined && value !== undefined) found.set(name.toLowerCase(), value);
    const label = found.get('label') ?? found.get('alt') ?? found.get('title') ?? '';
    const href = [found.get('href'), found.get('url'), found.get('src')].find(
      (value) => value?.startsWith('https://') === true,
    );
    if (href === undefined) return label;
    return `[${label === '' ? href : label}](${href})`;
  });
}

const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/u;
/** A line that starts with a bold label that stands alone or ends in a colon, a dash or an em dash. */
const BOLD_LABEL = /^\s*\*\*([^*\n]+?)\*\*\s*(?::|—|–|-(?=\s))?\s*(.*)$/u;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(.*)$/u;

function normal(label: string): string {
  return label
    .toLowerCase()
    .replace(/[:*_\s]+$/gu, '')
    .replace(/^[*_\s]+/gu, '')
    .replace(/\s+/gu, ' ');
}

interface Opening {
  readonly name: string;
  /** Text on the label's own line, after a colon or dash. */
  readonly inline: string;
}

/** The section a line opens, if it is a heading or a bold label. */
function opens(line: string): Opening | null {
  const heading = HEADING.exec(line);
  if (heading !== null) return { name: normal(heading[1] ?? ''), inline: '' };
  const bold = BOLD_LABEL.exec(line);
  if (bold === null) return null;
  const rest = (bold[2] ?? '').trim();
  const label = (bold[1] ?? '').trim();
  // A bold phrase that opens a sentence is prose; only a label stands alone or ends in punctuation.
  const labelled =
    rest === '' || /:\s*$/u.test(label) || /^\s*\*\*[^*\n]+\*\*\s*(?::|—|–|-)/u.test(line);
  return labelled ? { name: normal(label), inline: rest } : null;
}

function sectionOf(lines: readonly string[], names: readonly string[]): string[] | null {
  for (let at = 0; at < lines.length; at += 1) {
    const open = opens(lines[at] ?? '');
    if (open === null || !names.includes(open.name)) continue;
    const taken = open.inline === '' ? [] : [open.inline];
    for (let next = at + 1; next < lines.length; next += 1) {
      const line = lines[next] ?? '';
      if (opens(line) !== null) break;
      taken.push(line);
    }
    return taken;
  }
  return null;
}

function squash(text: string): string {
  return text
    .replace(/\s+/gu, ' ')
    .replace(/^\[[ xX]\]\s*/u, '')
    .trim();
}

/** List items, each with its indented continuation lines, or the prose as one entry. */
function criteriaOf(section: readonly string[]): string[] {
  const items: string[] = [];
  const prose: string[] = [];
  let current: string[] | null = null;
  for (const line of section) {
    const item = LIST_ITEM.exec(line);
    if (item !== null) {
      if (current !== null) items.push(current.join(' '));
      current = [item[2] ?? ''];
    } else if (line.trim() === '') {
      if (current !== null) items.push(current.join(' '));
      current = null;
    } else if (current !== null && /^\s+/u.test(line)) current.push(line.trim());
    else {
      if (current !== null) items.push(current.join(' '));
      current = null;
      prose.push(line.trim());
    }
  }
  if (current !== null) items.push(current.join(' '));
  const list = items.map(squash).filter((text) => text !== '');
  if (list.length > 0) return list;
  const one = squash(prose.join(' '));
  return one === '' ? [] : [one];
}

function whyOf(section: readonly string[]): string {
  const text = squash(section.join(' ').replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+/u, ''));
  if (text === '') return '';
  const first = text.split(/(?<=[.!?])\s+/u)[0] ?? text;
  return clipText(first, WHY_MAX);
}

/**
 * The why and the criteria an issue's own words give. A section is a heading or a bold label named
 * Done when, Acceptance criteria or Definition of done (criteria) or End-user value, Why or Problem (why); it runs
 * to the next heading or bold label. Nothing is made up: an issue with neither section yields none.
 */
export function readIssueText(description: string | null): IssueText {
  const body = plainLinks(description ?? '');
  const lines = body.split(/\r?\n/u);
  const done = sectionOf(lines, CRITERIA_LABELS);
  const why = sectionOf(lines, WHY_LABELS);
  return {
    why: why === null ? '' : whyOf(why),
    criteria: done === null ? [] : criteriaOf(done),
    body,
  };
}
