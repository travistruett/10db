import {
  BuilderOwns,
  CARD_DECIDER,
  CARD_OWNS,
  CardDecider,
  EventType,
  InboxOption,
  InboxState,
  type InboxItemDto,
} from '@10db/contracts';
import { listInbox, updateInboxItem, type Json, type WriteContext } from '@10db/db';
import { z } from 'zod';
import { CardTier } from './card-tier';

const ASK = CardTier.Ask;

/** The `detail` key of a status card that becomes an ask when its cause outlasts its deadline. */
export const STATUS_ESCALATION = 'statusEscalation';

/** The `detail` key of a card that became an ask: it is no longer a status, whatever a repeat says. */
export const ESCALATED_AT = 'escalatedAt';

/** How long a status stands before its escalation fires. */
export const STATUS_ESCALATES_AFTER_MS = 30 * 60_000;

/** What a status card turns into once it has stood too long: the builder's ask, with its answers. */
export interface StatusEscalation {
  readonly afterMs: number;
  readonly owns: BuilderOwns;
  readonly options: readonly InboxOption[];
  /** The ask's own title, when it asks a question the status does not; the status keeps its own. */
  readonly title?: string;
  /** Detail keys the ask's answers read, merged in when it escalates. */
  readonly detail?: Record<string, Json>;
}

/** The stored escalation, read back from the database. */
const StoredEscalation = z.object({
  afterMs: z.number().int().positive(),
  owns: z.enum(BuilderOwns),
  options: z.array(InboxOption).min(1),
  title: z.string().optional(),
  detail: z.record(z.string(), z.json()).optional(),
});

/** An escalation as the card stores it. */
export function escalationDetail(escalation: StatusEscalation): Json {
  return {
    afterMs: escalation.afterMs,
    owns: escalation.owns,
    // Every field of an answer comes along: one that needs a note, or can't be undone, says so after it escalates.
    options: escalation.options.map((o) => ({
      label: o.label,
      description: o.description,
      ...(o.undo === undefined ? {} : { undo: o.undo }),
      ...(o.needsNote === undefined ? {} : { needsNote: o.needsNote }),
    })),
    ...(escalation.title === undefined ? {} : { title: escalation.title }),
    ...(escalation.detail ? { detail: escalation.detail } : {}),
  };
}

/** Whether the card has already become the builder's ask. */
export function hasEscalated(card: Pick<InboxItemDto, 'detail'>): boolean {
  return card.detail?.[ESCALATED_AT] !== undefined;
}

/**
 * Turns every open status card past its deadline into the builder's ask, in place: the same row, now decided
 * by the builder with its answers, and a triage event so the desktop and the phone tell the builder as they
 * do for a card that just opened. Returns how many it turned.
 */
export function escalateDueStatusCards(ctx: WriteContext): number {
  let turned = 0;
  for (const item of listInbox(ctx.tx, { states: [InboxState.Open] })) {
    const stored = item.detail?.[STATUS_ESCALATION];
    if (stored === undefined) continue;
    // The detail is JSON read back from the database: a boundary, so parse it.
    const parsed = StoredEscalation.safeParse(stored);
    if (!parsed.success) continue;
    const escalation = parsed.data;
    if (Date.parse(ctx.now) < Date.parse(item.createdAt) + escalation.afterMs) continue;
    const rest = Object.fromEntries(
      Object.entries(item.detail ?? {}).filter(([key]) => key !== STATUS_ESCALATION),
    );
    updateInboxItem(ctx, item.id, {
      ...(escalation.title === undefined ? {} : { title: escalation.title }),
      options: escalation.options,
      tier: ASK,
      decider: CardDecider.Builder,
      detail: {
        ...rest,
        ...escalation.detail,
        [CARD_DECIDER]: CardDecider.Builder,
        [CARD_OWNS]: escalation.owns,
        [ESCALATED_AT]: ctx.now,
      },
    });
    ctx.emit({
      type: EventType.InboxTriaged,
      entityType: 'inbox',
      entityId: item.id,
      data: { routedBy: item.routedBy, toBuilder: true },
    });
    turned += 1;
  }
  return turned;
}
