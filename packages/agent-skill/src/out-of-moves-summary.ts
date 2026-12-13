import { BatchId, InboxKind, InboxState, WorkstreamId } from '@10db/contracts';
import { z } from 'zod';
import type { InboxCardView } from './api-views';

// The daemon's `OutOfMovesKind` and `OutOfMovesDetail` (`apps/daemon/src/inbox/out-of-moves-card.ts`),
// written twice because a package never imports an app: a change there changes these.
// `apps/daemon/test/agent-skill-details.test.ts` compares them.
const OutOfMovesKind = {
  Gate: 'gate',
  Run: 'run',
  Recovery: 'recovery',
  Ci: 'ci',
  Stall: 'stall',
  NothingBuilt: 'nothing_built',
  Unproven: 'unproven',
} as const;
type OutOfMovesKind = (typeof OutOfMovesKind)[keyof typeof OutOfMovesKind];

const OutOfMovesDetail = z.object({
  kind: z.enum(OutOfMovesKind),
  more: z.number().int().positive(),
  batchId: BatchId.nullable(),
  workstreamId: WorkstreamId.nullable(),
  outside: z.boolean().optional(),
});

/** What the Inbox reads say of an out-of-moves card, from its stored detail and state alone. */
export interface OutOfMovesSummary {
  /** What had stopped when 10db raised the card. It is history: the card's `state` says what holds now. */
  readonly stopped: OutOfMovesKind;
  /** True for `unproven`, which 10db raises only for a landed change; null where the detail doesn't say. */
  readonly changeLanded: true | null;
  /** `proof` on an open `unproven` card; null is "not said", never "nothing left". */
  readonly outstanding: 'proof' | null;
  /** `builder`: the daemon refuses an agent's answer, delegation or not. `unknown` is no permission. */
  readonly decider: 'builder' | 'unknown';
  /** What an open card's `Spend More Attempts` would allow next. It is not a count of tries made. */
  readonly nextAllowance: number | null;
}

/**
 * The summary of a Flag card holding the producer's detail, or null for any other card. It copies no other
 * key of the detail and reads no title or body.
 */
export function outOfMovesOf(
  card: Pick<InboxCardView, 'kind' | 'state' | 'detail'>,
): OutOfMovesSummary | null {
  if (card.kind !== InboxKind.Flag) return null;
  const parsed = OutOfMovesDetail.safeParse(card.detail?.['outOfMoves']);
  if (!parsed.success) return null;
  const { kind, more } = parsed.data;
  const open = card.state === InboxState.Open;
  const unproven = kind === OutOfMovesKind.Unproven;
  // The one kind the daemon keeps for the builder (`apps/daemon/src/inbox/service.ts`, `answer`).
  const builderOnly = open && unproven;
  return {
    stopped: kind,
    changeLanded: unproven ? true : null,
    outstanding: builderOnly ? 'proof' : null,
    decider: builderOnly ? 'builder' : 'unknown',
    // A run that built nothing offers no more tries.
    nextAllowance: open && kind !== OutOfMovesKind.NothingBuilt ? more : null,
  };
}
