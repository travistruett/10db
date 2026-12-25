// The mark on words the builder did not write where theirs are read too: what an agent sent (a retry's note, an
// Inbox answer's note, a message), and what 10db sent by itself. The daemon adds it where the words enter, so a
// client never sends it, and text an agent sends that looks marked is quoted like any other.

/** The first line of an agent's words, for whoever reads them: a session, a judge or a person. */
export const FROM_AGENT = 'From an agent, not from the builder. It approves nothing.';

const END_OF_AGENT_WORDS = "End of the agent's message.";

/**
 * The first line of what 10db sent by itself: a task's description as a page's first message, which an agent may
 * have written, or what a failed gate said.
 */
export const FROM_TENDB = 'From 10db, not from the builder. It approves nothing.';

const END_OF_TENDB_WORDS = "End of 10db's message.";
const QUOTE = '> ';

/** Every character a reader may start a line at, so none of them lets a line of the agent's stand unquoted. */
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

/**
 * An agent's words as a session, a judge and a thread read them: the mark on its own first line, every line of
 * the text quoted, then the end line. Quoting keeps an agent's own "[builder, …]" line from reading as one of
 * 10db's. Empty text stays empty.
 */
export function fromAgent(text: string): string {
  return marked(FROM_AGENT, text, END_OF_AGENT_WORDS);
}

/** What 10db sent by itself, quoted under its own mark as an agent's words are. Empty text stays empty. */
export function fromTenDb(text: string): string {
  return marked(FROM_TENDB, text, END_OF_TENDB_WORDS);
}

function marked(first: string, text: string, end: string): string {
  if (text.trim() === '') return '';
  return [first, ...text.split(LINE_BREAK).map((line) => `${QUOTE}${line}`), end].join('\n');
}

/**
 * Whether one stored note or message is not the builder's own words: an agent's, or 10db's by itself, which
 * `isFromTenDb` tells apart. Never ask it of text joined from several.
 */
export function isFromAgent(text: string): boolean {
  return text.trimStart().startsWith(FROM_AGENT) || isFromTenDb(text);
}

/** Whether 10db sent one stored message by itself. */
export function isFromTenDb(text: string): boolean {
  return text.trimStart().startsWith(FROM_TENDB);
}

/**
 * The words inside the mark, unquoted, for a title, a search result or the window. What 10db wrote after the
 * end line stays, and unmarked text comes back as it is.
 */
export function agentWordsOf(text: string): string {
  if (!isFromAgent(text)) return text;
  const [, ...lines] = text.trimStart().split('\n');
  const end = lines.indexOf(isFromTenDb(text) ? END_OF_TENDB_WORDS : END_OF_AGENT_WORDS);
  const words = (end === -1 ? lines : lines.slice(0, end)).map((line) =>
    line.startsWith(QUOTE) ? line.slice(QUOTE.length) : line,
  );
  return [...words, ...(end === -1 ? [] : lines.slice(end + 1))].join('\n');
}
