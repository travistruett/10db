import {
  InboxKind,
  InboxState,
  SendState,
  type InboxItemId,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';

/** A question that is out with someone: sent, not yet answered, and not returned to the builder. */
export interface SentCard {
  readonly inboxItemId: InboxItemId;
  readonly projectId: ProjectId;
  readonly title: string;
  /** The workstreams whose run asked it. */
  readonly workstreamIds: readonly WorkstreamId[];
  /** The people it is waiting on, in routing order. */
  readonly names: readonly string[];
  /** When the wait started: the send, or the builder's last Keep Waiting. */
  readonly since: string;
}

/**
 * The open question cards that wait on other people. A card that came back (its timer ran out, or its
 * recipients disagree) is the builder's again and is not listed, so a line saying "waiting on Mark" never
 * contradicts the Inbox's Open tab.
 */
export function sentCards(db: DbReader, projectId?: ProjectId): SentCard[] {
  const sends = db
    .select({ send: schema.stakeholderSends, card: schema.inboxItems })
    .from(schema.stakeholderSends)
    .innerJoin(schema.inboxItems, eq(schema.inboxItems.id, schema.stakeholderSends.inboxItemId))
    .where(
      and(
        eq(schema.stakeholderSends.state, SendState.Sent),
        isNull(schema.stakeholderSends.returnedAt),
        eq(schema.inboxItems.state, InboxState.Open),
        ...(projectId === undefined ? [] : [eq(schema.inboxItems.projectId, projectId)]),
      ),
    )
    .orderBy(asc(schema.stakeholderSends.createdAt))
    .all();
  if (sends.length === 0) return [];
  const names = new Map<string, string[]>();
  for (const person of db
    .select({
      sendId: schema.stakeholderSendPeople.sendId,
      name: schema.stakeholderSendPeople.name,
    })
    .from(schema.stakeholderSendPeople)
    .where(
      and(
        inArray(
          schema.stakeholderSendPeople.sendId,
          sends.map(({ send }) => send.id),
        ),
        eq(schema.stakeholderSendPeople.recipient, true),
      ),
    )
    .orderBy(asc(schema.stakeholderSendPeople.sendId), asc(schema.stakeholderSendPeople.position))
    .all())
    names.set(person.sendId, [...(names.get(person.sendId) ?? []), person.name]);
  return sends.map(({ send, card }) => {
    return {
      inboxItemId: card.id,
      projectId: card.projectId,
      title: card.title,
      workstreamIds: card.targets.map((t) => t.workstreamId),
      names: names.get(send.id) ?? [],
      since: send.waitStartedAt ?? send.sentAt ?? send.createdAt,
    };
  });
}

/**
 * Who each run's question is out with, read once for any number of runs: the answer for a run is
 * null when none is. A run with a card of the builder's open as well is still waiting on the builder,
 * so it says nothing of Slack.
 */
export function waitingOnWorkstreams(
  db: DbReader,
): (workstreamId: WorkstreamId) => { names: string[]; since: string } | null {
  const sent = sentCards(db);
  if (sent.length === 0) return () => null;
  // A sent card names its own runs, so one set of every sent card is each run's own set too.
  const sentIds = new Set(sent.map((c) => c.inboxItemId));
  const builderCards = db
    .select({ id: schema.inboxItems.id, targets: schema.inboxItems.targets })
    .from(schema.inboxItems)
    .where(
      and(
        eq(schema.inboxItems.state, InboxState.Open),
        // Cards the run never waits on are not the builder's answer to give.
        notInArray(schema.inboxItems.kind, [
          InboxKind.Acceptance,
          InboxKind.Watchpoint,
          InboxKind.Feedback,
        ]),
      ),
    )
    .all()
    .filter((card) => !sentIds.has(card.id));
  const withBuilder = new Set(
    builderCards.flatMap((card) => card.targets.map((t) => t.workstreamId)),
  );
  return (workstreamId) => {
    if (withBuilder.has(workstreamId)) return null;
    const first = sent.find((c) => c.workstreamIds.includes(workstreamId));
    return first === undefined ? null : { names: [...first.names], since: first.since };
  };
}
