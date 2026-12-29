import {
  Answerer,
  ConversationItemKind,
  ForbiddenError,
  isFromAgent,
  parseItemBody,
} from '@10db/contracts';
import type { ConversationItemRow } from '@10db/db';
import { isHandoffRequest } from './explore-handoff';

// An agent may write in a conversation of the builder's, or press what has 10db write to it. What it asks waits and is
// sent like any other, with two limits read from each stored item, never from a turn's joined text: a turn is one ask,
// so it holds the builder's or agents' and never both, and a session with Full access is given only the builder's.

/** Whether a starter is an agent's: a message one wrote, by its mark, or a line of 10db's that one asked for. */
export function askedByAgent(item: ConversationItemRow): boolean {
  if (item.kind === ConversationItemKind.Message) {
    const { askedBy, text } = parseItemBody(item.kind, item.body);
    return askedBy === Answerer.Agent || isFromAgent(text);
  }
  return (
    item.kind === ConversationItemKind.ShapeEvent &&
    parseItemBody(item.kind, item.body).askedBy === Answerer.Agent
  );
}

/**
 * The starters at the front of the queue that one turn takes: all the builder's, or all agents'. A request for a
 * hand-off note takes a turn alone, as its reply is the note and nothing else.
 */
export function ofOneTurn(items: readonly ConversationItemRow[]): ConversationItemRow[] {
  const agents = items.map(askedByAgent);
  const alone = items.map(isHandoffRequest);
  const end = agents.findIndex(
    (by, at) => at > 0 && (by !== agents[0] || alone[0] === true || alone[at] === true),
  );
  return end === -1 ? [...items] : items.slice(0, end);
}

/** What an agent is refused with where what it asks would start or go on with a turn that has Full access. */
export const ONLY_BUILDER_WRITES = 'This session has Full access, so only you can write in it';

/** What the thread says of an agent's message that waited as Full access was turned on. */
export const AGENT_MESSAGE_NOT_SENT =
  "An agent's message wasn't sent, because this session has Full access now.";

/** Refuses to hand what an agent asked to a session that has Full access, in the write that marks it sent. */
export function refuseAgentsWithFullAccess(
  launch: { readonly fullAccess?: boolean },
  items: readonly ConversationItemRow[],
): void {
  if (launch.fullAccess === true && items.some(askedByAgent))
    throw new ForbiddenError(ONLY_BUILDER_WRITES);
}
