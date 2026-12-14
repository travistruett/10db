import {
  AGENT_OS_DETAIL,
  AgentOsDetail,
  InboxKind,
  InboxState,
  PrincipleStatement,
} from '@10db/contracts';
import type { InboxCardView } from './api-views';

/** What the Inbox reads say of one principle a card lists, never its title or words. */
export interface PrincipleDifference {
  readonly topicKey: string;
  /** 10db's Knowledge held no record under the key when the card was last written. */
  readonly recordMissing: boolean;
  /** The button the builder has for this principle in the app; an agent has no way to press it. */
  readonly appAction: 'Add' | 'Supersede' | null;
  /** Why the button on an open card can't be used. */
  readonly cannotApply: 'text_too_long' | null;
}

/**
 * The differences on a Flag card holding the producer's detail, or null for any other card. A closed card
 * keeps them as history, with no action. Which action, and whether the words fit, repeats the app's rows
 * (`apps/desktop/src/views/inbox/agent-os-rows.tsx`).
 */
export function principleDifferencesOf(
  card: Pick<InboxCardView, 'kind' | 'state' | 'detail'>,
): PrincipleDifference[] | null {
  if (card.kind !== InboxKind.Flag) return null;
  const parsed = AgentOsDetail.safeParse(card.detail?.[AGENT_OS_DETAIL]);
  if (!parsed.success) return null;
  const open = card.state === InboxState.Open;
  return parsed.data.rows.map(({ topicKey, statement, recorded }) => {
    const recordMissing = recorded === null;
    const fits = PrincipleStatement.safeParse(statement).success;
    const action = recordMissing ? 'Add' : 'Supersede';
    return {
      topicKey,
      recordMissing,
      appAction: open && fits ? action : null,
      cannotApply: open && !fits ? 'text_too_long' : null,
    };
  });
}
