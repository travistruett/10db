/**
 * The most of an issue's text a task carries. The description goes whole into the run's brief and into the pull
 * request body, which GitHub caps at 65,536 characters for everything the body says; 12,000 leaves room for
 * several such tasks in one pull request and is about 3,000 tokens of brief, far past what an issue is
 * usually written at.
 */
export const DESCRIPTION_MAX = 12_000;

const CONTROL = /\p{Cc}/gu;
/** Every control character except the line break and the tab. */
const BODY_CONTROL = /[^\P{Cc}\n\t]/gu;

/** One line of text from Linear: control characters and line breaks become spaces, and runs of space one. */
export function oneLineOf(text: string): string {
  return text.replace(CONTROL, ' ').replace(/\s+/gu, ' ').trim();
}

/**
 * A body from Linear as text a task and its pull request can carry: line ends are `\n`, control characters
 * other than the tab are gone, and nothing in it can open or close an HTML comment, which a pull request body
 * uses as markers.
 */
export function plainBody(text: string): string {
  return text
    .replace(/\r\n?/gu, '\n')
    .replace(BODY_CONTROL, '')
    .replaceAll('<!--', '<!- -')
    .replaceAll('-->', '- ->');
}

/** `text` cut to `room` characters at the last line end past its first half, or `room` when it has none. */
export function cutAtLine(text: string, room: number): string {
  if (text.length <= room) return text;
  const head = text.slice(0, room);
  const at = head.lastIndexOf('\n');
  return (at > room / 2 ? head.slice(0, at) : head).trimEnd();
}

/** What a task's description holds of an issue: the body cleaned, and cut with a closing line naming the issue. */
export function clippedDescription(body: string, key: string): string {
  const clean = plainBody(body).trim();
  if (clean.length <= DESCRIPTION_MAX) return clean;
  return `${cutAtLine(clean, DESCRIPTION_MAX)}\n\n[Cut here: ${key} goes on in Linear.]`;
}
