import type { ActivityRow } from '@10db/contracts';
import { codeSpans } from '../../shell/inline-code';
import { underLine } from './activity-decision';

// How a notice reads in Activity. The daemon writes its line to stand alone, so it often starts with the task's
// title; a row says the title under the line, so the line says only what happened.

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The line without the task's title: cut where it is the subject, "it" where it is quoted further in. */
function withoutTitle(line: string, title: string): string {
  const quoted = `"${title}"`;
  // A one-word title could be the line's own first word ("Session ended…"), so only a quoted one is cut.
  const subject = (title.includes(' ') ? [quoted, title] : [quoted]).find(
    (name) => line.startsWith(`${name} `) || line.startsWith(`${name}: `),
  );
  if (subject === undefined) return line.replace(quoted, 'it');
  const rest = line
    .slice(subject.length)
    .replace(/^:? (?:(?:is|was|has) )?/, '')
    .replace(/^gained (.+)$/, 'now runs $1 too');
  return rest === '' ? line : capital(rest);
}

const WEB_LINK = /https:\/\/[^\s<>"'`)\]]*[^\s<>"'`)\].,;:]/g;
const PULL_REQUEST = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)$/;
const CI_RUN = /^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\//;

/** What a link is called where its whole address would drown the words around it. */
export function linkWords(url: string): string {
  const pullRequest = PULL_REQUEST.exec(url)?.[1];
  if (pullRequest !== undefined) return `#${pullRequest}`;
  return CI_RUN.test(url) ? 'GitHub run' : url.replace(/^https:\/\//, '');
}

/** What happened, for a row that names its task under it. */
export function headlineOf(line: string, title: string | null): string {
  return (title === null ? line : withoutTitle(line, title)).replace(WEB_LINK, linkWords);
}

/** The body's first line that says something of its own: not a bare link, and not a heading over a list. */
function aboutOf(body: string): string {
  for (const line of body.split('\n')) {
    if (line.trimEnd().endsWith(':')) continue;
    const words = line.split(' ').filter((word) => word !== '' && word !== '-');
    while (words.at(-1)?.startsWith('https://') === true) words.pop();
    if (words.length > 0) return words.join(' ').replace(/:$/, '').replace(WEB_LINK, linkWords);
  }
  return '';
}

/** What stands under a row's headline: its task, or who decided it, or what the notice is about. */
export function underOf(row: ActivityRow, title: string | null): string {
  if (title !== null && !headlineOf(row.line, title).includes(title))
    return row.undone ? `${title} · Undone` : title;
  return row.decision === undefined ? aboutOf(row.body) : underLine(row);
}

export type NoticePart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'link'; readonly url: string };

/** A file or folder: rooted, three names deep, or ending in a file's extension; never "and/or". */
function isPath(word: string): boolean {
  if (!/^~?[\w@.+/-]+$/.test(word) || !word.includes('/')) return false;
  const names = word.split('/').filter((name) => name !== '');
  return (
    names.length > 2 ||
    (names.length > 1 && (/^[~/]/.test(word) || /\.[a-z][a-z0-9]{0,5}$/i.test(names.at(-1) ?? '')))
  );
}

const OPENING = '(["\'';
const CLOSING = ')]"\'.,;:';

/** A run of text with the links and paths among its words cut out, the punctuation around each left as text. */
function wordParts(text: string): NoticePart[] {
  return text.split(/(\s+)/).flatMap((word): NoticePart[] => {
    let from = 0;
    let to = word.length;
    while (from < to && OPENING.includes(word.charAt(from))) from += 1;
    while (to > from && CLOSING.includes(word.charAt(to - 1))) to -= 1;
    const inner = word.slice(from, to);
    const part: NoticePart | null = inner.startsWith('https://')
      ? { kind: 'link', url: inner }
      : isPath(inner)
        ? { kind: 'code', text: inner }
        : null;
    if (part === null) return [{ kind: 'text', text: word }];
    return [
      { kind: 'text', text: word.slice(0, from) },
      part,
      { kind: 'text', text: word.slice(to) },
    ];
  });
}

/** A notice's body cut into its words, its web links, and the code and paths it names. */
export function noticeParts(body: string): NoticePart[] {
  const parts: NoticePart[] = [];
  for (const span of codeSpans(body))
    for (const part of span.code
      ? [{ kind: 'code' as const, text: span.text }]
      : wordParts(span.text)) {
      const last = parts.at(-1);
      if (part.kind === 'text' && last?.kind === 'text')
        parts[parts.length - 1] = { kind: 'text', text: last.text + part.text };
      else if (part.kind === 'link' || part.text !== '') parts.push(part);
    }
  return parts;
}

const DAY = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const DAY_MS = 24 * 60 * 60 * 1000;

/** The day a row stands under: Today, Yesterday, or its date. */
export function dayOf(at: string, now: number): string {
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return 'Today';
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  // Half a day before midnight is the day before, whatever a clock change made its length.
  if (day === new Date(midnight - DAY_MS / 2).toDateString()) return 'Yesterday';
  return DAY.format(new Date(at));
}
