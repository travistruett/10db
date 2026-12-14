import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentOsPrinciple, AgentOsState } from '@10db/contracts';

/**
 * The principles a `principles.md` states, or null when 10db can't read them from its layout. Each one
 * names its Knowledge record on a `*Knowledge:* \`topic.key\`` line; where its words sit relative to that
 * line is not known to this module, so it reads none rather than guess words a record would take.
 */
export function parsePrinciples(_markdown: string): readonly AgentOsPrinciple[] | null {
  return null;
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
export function readPrinciplesFile(folder: string, parse: typeof parsePrinciples): AgentOsRead {
  let text: string;
  try {
    text = readFileSync(join(folder, 'principles.md'), 'utf8');
  } catch {
    return { state: AgentOsState.NotFound };
  }
  const parsed = parse(text);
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
