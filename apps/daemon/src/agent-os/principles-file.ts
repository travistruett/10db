import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentOsPrinciple, AgentOsState } from '@10db/contracts';

/** A principle starts at column one: its number, then its bold opening sentence. */
const ENTRY = /^\d+\.\s(?=\*\*)/;
const KNOWLEDGE = '*Knowledge:*';
/** The opening sentence, the words that follow it, and the key with nothing but punctuation after. */
const PARTS = /^\*\*(.+?)\*\*(.*?)\*Knowledge:\*\s*`([^`]+)`\s*\p{P}*$/u;

/**
 * The principles a `principles.md` states. Each is one numbered paragraph: a bold opening sentence,
 * any more words, an optional `*Mechanism:*` and one `*Knowledge:* \`topic.key\``. Its words stop before
 * the mechanism. Null when the file has none, or any numbered one has another shape, so words that
 * are only part of a principle never reach a record.
 */
export function parsePrinciples(markdown: string): readonly AgentOsPrinciple[] | null {
  const paragraphs: string[] = [];
  let open = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (ENTRY.test(line)) {
      paragraphs.push(line.replace(ENTRY, '').trim());
      open = true;
    } else if (line.trim() === '' || line.startsWith('#')) {
      open = false;
    } else if (open) {
      paragraphs.push(`${paragraphs.pop() ?? ''} ${line.trim()}`);
    }
  }
  const principles: AgentOsPrinciple[] = [];
  for (const paragraph of paragraphs) {
    const [, title, rest = '', topicKey] = PARTS.exec(paragraph) ?? [];
    if (title === undefined || topicKey === undefined) return null;
    if (paragraph.split(KNOWLEDGE).length !== 2) return null;
    const [more = ''] = rest.split('*Mechanism:*');
    principles.push({ topicKey, title, statement: `${title}${more}`.trimEnd() });
  }
  return principles.length === 0 ? null : principles;
}

export type AgentOsRead =
  | { readonly state: typeof AgentOsState.Found; readonly principles: readonly AgentOsPrinciple[] }
  | { readonly state: typeof AgentOsState.NotFound | typeof AgentOsState.Unreadable };

/** The words as a record holds them: no bold marks, and a wrapped paragraph on one line. */
const asRecorded = (statement: string): string =>
  statement.normalize('NFC').replaceAll('**', '').replace(/\s+/g, ' ').trim();

/**
 * Reads the principles of the agent-os folder, which 10db never writes. A principle whose key no record
 * can have is left out, and a key named twice counts the first time.
 */
export function readPrinciplesFile(folder: string): AgentOsRead {
  let text: string;
  try {
    text = readFileSync(join(folder, 'principles.md'), 'utf8');
  } catch (err) {
    const missing = err instanceof Error && 'code' in err && err.code === 'ENOENT';
    return { state: missing ? AgentOsState.NotFound : AgentOsState.Unreadable };
  }
  const parsed = parsePrinciples(text);
  if (parsed === null) return { state: AgentOsState.Unreadable };
  const byKey = new Map<string, AgentOsPrinciple>();
  for (const found of parsed) {
    const principle = AgentOsPrinciple.safeParse({
      ...found,
      statement: asRecorded(found.statement),
    }).data;
    if (principle !== undefined && !byKey.has(principle.topicKey))
      byKey.set(principle.topicKey, principle);
  }
  return { state: AgentOsState.Found, principles: [...byKey.values()] };
}
