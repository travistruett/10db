import { ConversationItemKind, ForbiddenError, isFromAgent, parseItemBody } from '@10db/contracts';
import type { ConversationItemRow } from '@10db/db';

// An agent may write in a conversation of the builder's. Its message waits and is sent like any other, with two
// limits read from each stored message, never from a turn's joined text: a turn is one ask, so it holds the
// builder's words or agents' and never both, and a session with Full access is given only the builder's.

/** Whether a starter is a message an agent wrote, by the mark it was stored under. */
export function wroteByAgent(item: ConversationItemRow): boolean {
  return (
    item.kind === ConversationItemKind.Message &&
    isFromAgent(parseItemBody(item.kind, item.body).text)
  );
}

/** The starters at the front of the queue that one turn takes: all the builder's, or all agents'. */
export function ofOneTurn(items: readonly ConversationItemRow[]): ConversationItemRow[] {
  const agents = items.map(wroteByAgent);
  const other = agents.findIndex((by) => by !== agents[0]);
  return other === -1 ? [...items] : items.slice(0, other);
}

/** What an agent is refused a message with where the session has Full access. */
export const ONLY_BUILDER_WRITES = 'This session has Full access, so only you can write in it';

/** What the thread says of an agent's message that waited as Full access was turned on. */
export const AGENT_MESSAGE_NOT_SENT =
  "An agent's message wasn't sent, because this session has Full access now.";

/** Refuses to hand an agent's message to a session that has Full access, in the write that marks it sent. */
export function refuseAgentsWithFullAccess(
  launch: { readonly fullAccess?: boolean },
  items: readonly ConversationItemRow[],
): void {
  if (launch.fullAccess === true && items.some(wroteByAgent))
    throw new ForbiddenError(ONLY_BUILDER_WRITES);
}
