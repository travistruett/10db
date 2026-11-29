import {
  ConflictError,
  EventType,
  InvalidError,
  mintId,
  NotFoundError,
  SendState,
  type AskedQuestion,
  type InboxItemId,
  type OutboundHit,
  type PersonId,
  type ProjectId,
  type StakeholderSendDto,
  type StakeholderSendId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import * as schema from '../schema';
import { cardRunIds } from './card-runs';
import type { DbReader, WriteContext } from './store';

/** Stands in `text_sha256` of a draft the builder edited, until a post replaces it with the text's hash. */
const BUILDER_EDITED = 'builder-edited';

type SendRow = typeof schema.stakeholderSends.$inferSelect;
type HeldBy = Exclude<NonNullable<SendRow['heldBy']>, 'first_send'>;

/** A person in a send's conversation. A recipient can answer; anyone else only talks. */
export interface SendPersonInput {
  readonly userId: string;
  readonly personId: PersonId | null;
  readonly name: string;
  readonly recipient: boolean;
}

export interface OpenSendRow {
  readonly id: StakeholderSendId;
  readonly inboxItemId: InboxItemId;
  readonly teamId: string | null;
  readonly people: readonly SendPersonInput[];
  readonly channelId: string;
  readonly threadTs: string;
  readonly messageTs: string;
  readonly lastReadTs: string;
  readonly movedFrom: {
    channelId: string;
    threadTs: string;
    messageTs: string;
    lastReadTs: string | null;
  } | null;
  readonly sentAt: string;
  readonly waitStartedAt: string;
  readonly remindedAt: string | null;
  readonly returnedAt: string | null;
  readonly returnedReason: 'timer' | 'disagreed' | 'asked' | null;
  readonly handledThroughTs: string | null;
  readonly autoAnswers: number;
  readonly asked: AskedQuestion | null;
  readonly proposal: { choice: string; confidence: number; ts: string | null } | null;
  readonly settledThroughTs: string | null;
  readonly askedWhichWayAt: string | null;
  readonly askedWhichWayTs: string | null;
  readonly approvalSeenAt: string | null;
  readonly approvalBy: PersonId | null;
  readonly loneReplyPendingSince: string | null;
}

function personInput(p: typeof schema.stakeholderSendPeople.$inferSelect): SendPersonInput {
  return { userId: p.userId, personId: p.personId, name: p.name, recipient: p.recipient };
}

function peopleOf(db: DbReader, sendId: StakeholderSendId): SendPersonInput[] {
  return db
    .select()
    .from(schema.stakeholderSendPeople)
    .where(eq(schema.stakeholderSendPeople.sendId, sendId))
    .orderBy(asc(schema.stakeholderSendPeople.position))
    .all()
    .map(personInput);
}

function toDto(row: SendRow, people: readonly SendPersonInput[]): StakeholderSendDto {
  return {
    id: row.id,
    inboxItemId: row.inboxItemId,
    teamId: row.teamId,
    state: row.state,
    people: [...people],
    text: row.text,
    hits: row.hits,
    permalink: row.permalink,
    sentAt: row.sentAt,
    remindedAt: row.remindedAt,
    answeredAt: row.answeredAt,
    returnedAt: row.returnedAt,
    returnedReason: row.returnedReason,
    asked: row.asked,
    autoAnswers: row.autoAnswers,
    // A draft held for a first send, before that hold was removed, reads as one held for review.
    heldBy: row.heldBy === 'first_send' ? 'review' : row.heldBy,
    proposal: row.proposal && { choice: row.proposal.choice, confidence: row.proposal.confidence },
    askedWhichWay: row.askedWhichWayAt !== null,
    conversation: [],
    reply: row.reply,
    replyVia: row.replyVia,
    readAs: row.readAs,
    answeredBy: row.answeredBy,
    error: row.error,
  };
}

function getRow(db: DbReader, id: StakeholderSendId): SendRow {
  const row = db
    .select()
    .from(schema.stakeholderSends)
    .where(eq(schema.stakeholderSends.id, id))
    .get();
  if (!row) throw new NotFoundError('stakeholder send', id);
  return row;
}

/** Reads the row, refuses a move from any state not in `from`, and answers the row it checked. */
function guarded(
  ctx: WriteContext,
  id: StakeholderSendId,
  move: string,
  from: readonly SendState[],
): SendRow {
  const row = getRow(ctx.tx, id);
  if (!from.includes(row.state))
    throw new ConflictError(`A send that is ${row.state} cannot ${move}`);
  return row;
}

function change(
  ctx: WriteContext,
  row: SendRow,
  set: Partial<typeof schema.stakeholderSends.$inferInsert>,
): void {
  ctx.tx
    .update(schema.stakeholderSends)
    .set({ ...set, updatedAt: ctx.now })
    .where(eq(schema.stakeholderSends.id, row.id))
    .run();
  ctx.emit({
    type: EventType.StakeholderSendChanged,
    entityType: 'stakeholder_send',
    entityId: row.id,
    data: {
      inboxItemId: row.inboxItemId,
      workstreamIds: cardRunIds(ctx.tx, row.inboxItemId),
      state: set.state ?? row.state,
      // Only the change that starts a return says so: a question asked on an already returned send does not.
      ...(row.returnedAt === null && typeof set.returnedAt === 'string' ? { returned: true } : {}),
    },
  });
}

/**
 * The draft for a card, one recipient row each; a card has at most one send. Reads each recipient's
 * contact in `teamId`; InvalidError when one has none.
 */
export function insertDraft(
  ctx: WriteContext,
  input: {
    readonly inboxItemId: InboxItemId;
    readonly teamId: string;
    readonly recipients: readonly PersonId[];
    readonly text: string;
    readonly hits: readonly OutboundHit[];
  },
): StakeholderSendDto {
  const contacts = input.recipients.map((personId) => {
    const row = ctx.tx
      .select({
        userId: schema.personContacts.userId,
        name: schema.people.name,
      })
      .from(schema.personContacts)
      .innerJoin(schema.people, eq(schema.people.id, schema.personContacts.personId))
      .where(
        and(
          eq(schema.personContacts.personId, personId),
          eq(schema.personContacts.teamId, input.teamId),
        ),
      )
      .get();
    if (!row) throw new InvalidError(`${personId} has no Slack contact in this workspace`);
    return { personId, ...row };
  });
  const id = mintId('StakeholderSend');
  ctx.tx
    .insert(schema.stakeholderSends)
    .values({
      id,
      inboxItemId: input.inboxItemId,
      teamId: input.teamId,
      state: SendState.Draft,
      text: input.text,
      hits: [...input.hits],
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .run();
  contacts.forEach((c, position) => {
    ctx.tx
      .insert(schema.stakeholderSendPeople)
      .values({
        sendId: id,
        userId: c.userId,
        personId: c.personId,
        name: c.name,
        recipient: true,
        position,
      })
      .run();
  });
  const row = getRow(ctx.tx, id);
  ctx.emit({
    type: EventType.StakeholderSendChanged,
    entityType: 'stakeholder_send',
    entityId: id,
    data: {
      inboxItemId: input.inboxItemId,
      workstreamIds: cardRunIds(ctx.tx, input.inboxItemId),
      state: row.state,
    },
  });
  return toDto(row, peopleOf(ctx.tx, row.id));
}

export function updateDraft(
  ctx: WriteContext,
  id: StakeholderSendId,
  edit: {
    readonly text: string;
    readonly hits: readonly OutboundHit[];
    /** The builder wrote this text: a later Send posts it, and the draft is not composed again. */
    readonly byBuilder?: boolean;
  },
): void {
  const row = guarded(ctx, id, 'be edited', [SendState.Draft]);
  change(ctx, row, {
    text: edit.text,
    hits: [...edit.hits],
    ...(edit.byBuilder === true ? { textSha256: BUILDER_EDITED } : {}),
  });
}

export function setHeldBy(ctx: WriteContext, id: StakeholderSendId, heldBy: HeldBy | null): void {
  const row = guarded(ctx, id, 'be held', [SendState.Draft]);
  change(ctx, row, { heldBy });
}

/** The post is about to be made. A hold released by the builder makes the thread a reviewed one. */
export function markSending(
  ctx: WriteContext,
  id: StakeholderSendId,
  input: {
    readonly textSha256: string;
    readonly threadTs: string | null;
    /** The conversation the post goes to, kept so a crash can look for it there. */
    readonly channelId?: string | null;
    readonly startedAt: string;
  },
): void {
  const row = guarded(ctx, id, 'start sending', [SendState.Draft]);
  change(ctx, row, {
    state: SendState.Sending,
    textSha256: input.textSha256,
    threadTs: input.threadTs,
    channelId: input.channelId ?? null,
    startedAt: input.startedAt,
    newThread: input.threadTs === null,
    reviewed: row.heldBy !== null,
    heldBy: null,
  });
}

/** The conversation a send in flight is posting to, once it is opened. */
export function setSendChannel(ctx: WriteContext, id: StakeholderSendId, channelId: string): void {
  const row = guarded(ctx, id, 'take a channel', [SendState.Sending]);
  change(ctx, row, { channelId });
}

export function markSent(
  ctx: WriteContext,
  id: StakeholderSendId,
  input: {
    readonly channelId: string;
    readonly threadTs: string;
    readonly messageTs: string;
    readonly permalink: string | null;
    readonly at: string;
  },
): void {
  const row = guarded(ctx, id, 'be marked sent', [SendState.Sending]);
  change(ctx, row, {
    state: SendState.Sent,
    channelId: input.channelId,
    threadTs: input.threadTs,
    messageTs: input.messageTs,
    permalink: input.permalink,
    sentAt: input.at,
    lastReadTs: input.messageTs,
    waitStartedAt: input.at,
  });
}

export function markSettled(ctx: WriteContext, id: StakeholderSendId, throughTs: string): void {
  const row = guarded(ctx, id, 'settle', [SendState.Sent]);
  change(ctx, row, { settledThroughTs: throughTs });
}

export function markAskedWhichWay(
  ctx: WriteContext,
  id: StakeholderSendId,
  input: { readonly at: string; readonly ts: string; readonly throughTs: string },
): void {
  const row = guarded(ctx, id, 'ask which way', [SendState.Sent]);
  change(ctx, row, {
    askedWhichWayAt: input.at,
    askedWhichWayTs: input.ts,
    settledThroughTs: input.throughTs,
  });
}

export function markApprovalSeen(
  ctx: WriteContext,
  id: StakeholderSendId,
  seen: { readonly at: string; readonly by: PersonId } | null,
): void {
  const row = guarded(ctx, id, 'see an approval', [SendState.Sent]);
  change(ctx, row, { approvalSeenAt: seen?.at ?? null, approvalBy: seen?.by ?? null });
}

export function markLoneReplyPending(
  ctx: WriteContext,
  id: StakeholderSendId,
  at: string | null,
): void {
  const row = guarded(ctx, id, 'hold a lone reply', [SendState.Sent]);
  change(ctx, row, { loneReplyPendingSince: at });
}

function addPeople(
  ctx: WriteContext,
  id: StakeholderSendId,
  added: readonly SendPersonInput[],
): void {
  const have = new Set(peopleOf(ctx.tx, id).map((p) => p.userId));
  let position = have.size;
  for (const person of added) {
    if (have.has(person.userId)) continue;
    have.add(person.userId);
    ctx.tx
      .insert(schema.stakeholderSendPeople)
      .values({ sendId: id, ...person, position: position++ })
      .run();
  }
}

export function addPeopleToSend(
  ctx: WriteContext,
  id: StakeholderSendId,
  added: readonly SendPersonInput[],
): void {
  const row = guarded(ctx, id, 'take more people', [SendState.Sent]);
  addPeople(ctx, id, added);
  change(ctx, row, {});
}

/** The question reposted in a group DM; the old thread is kept so a reply there still counts. */
export function moveSend(
  ctx: WriteContext,
  id: StakeholderSendId,
  input: {
    readonly channelId: string;
    readonly threadTs: string;
    readonly messageTs: string;
    readonly permalink: string | null;
    readonly added: readonly SendPersonInput[];
  },
): void {
  const row = guarded(ctx, id, 'move', [SendState.Sent]);
  addPeople(ctx, id, input.added);
  change(ctx, row, {
    movedFrom:
      row.channelId !== null && row.threadTs !== null && row.messageTs !== null
        ? {
            channelId: row.channelId,
            threadTs: row.threadTs,
            messageTs: row.messageTs,
            lastReadTs: row.lastReadTs,
          }
        : null,
    channelId: input.channelId,
    threadTs: input.threadTs,
    messageTs: input.messageTs,
    permalink: input.permalink,
    lastReadTs: input.messageTs,
    // What the old conversation had reached does not carry to the new one: it settles again there.
    proposal: null,
    approvalSeenAt: null,
    approvalBy: null,
    loneReplyPendingSince: null,
    askedWhichWayAt: null,
    askedWhichWayTs: null,
    settledThroughTs: null,
  });
}

/** Moves the read cursor of a send forward; it never moves back. */
export function setLastRead(ctx: WriteContext, id: StakeholderSendId, ts: string): void {
  const row = guarded(ctx, id, 'move its read cursor', [SendState.Sent]);
  if (row.lastReadTs === null || compareTsText(ts, row.lastReadTs) > 0)
    change(ctx, row, { lastReadTs: ts });
}

/** Slack timestamps compare as numbers: seconds, then the part after the dot. */
function compareTsText(a: string, b: string): number {
  const [aSec = '0', aFrac = '0'] = a.split('.');
  const [bSec = '0', bFrac = '0'] = b.split('.');
  return Number(aSec) - Number(bSec) || Number(aFrac) - Number(bFrac);
}

export function markReminded(ctx: WriteContext, id: StakeholderSendId, at: string): void {
  const row = guarded(ctx, id, 'be reminded', [SendState.Sent]);
  change(ctx, row, { remindedAt: at });
}

export function setProposal(
  ctx: WriteContext,
  id: StakeholderSendId,
  proposal: {
    readonly choice: string;
    readonly confidence: number;
    readonly ts: string | null;
  } | null,
): void {
  const row = guarded(ctx, id, 'take a proposal', [SendState.Sent]);
  change(ctx, row, { proposal });
}

export function markAnswered(
  ctx: WriteContext,
  id: StakeholderSendId,
  input: {
    readonly reply: { readonly text: string; readonly userId: string; readonly ts: string };
    readonly readAs: 'option' | 'own_words' | 'approved';
    readonly answeredBy: PersonId | null;
    readonly replyVia: 'thread' | 'top_level';
  },
): void {
  const row = guarded(ctx, id, 'be answered', [SendState.Sent]);
  change(ctx, row, {
    state: SendState.Answered,
    reply: { ...input.reply },
    readAs: input.readAs,
    answeredBy: input.answeredBy,
    replyVia: input.replyVia,
    answeredAt: ctx.now,
  });
}

export function closeSend(
  ctx: WriteContext,
  id: StakeholderSendId,
  reason: 'builder' | 'taken_back' | 'cancelled',
): void {
  const row = guarded(ctx, id, 'close', [SendState.Draft, SendState.Sending, SendState.Sent]);
  change(ctx, row, { state: SendState.Closed, closedReason: reason });
}

export function failSend(ctx: WriteContext, id: StakeholderSendId, error: string): void {
  const row = guarded(ctx, id, 'fail', [SendState.Sending, SendState.Sent]);
  change(ctx, row, { state: SendState.Failed, error });
}

export function markReturned(
  ctx: WriteContext,
  id: StakeholderSendId,
  reason: 'timer' | 'disagreed' | 'asked',
): void {
  const row = guarded(ctx, id, 'be returned', [SendState.Sent]);
  change(ctx, row, { returnedAt: ctx.now, returnedReason: reason });
}

/** The builder keeps waiting: both timers restart from `at`. */
export function keepWaiting(ctx: WriteContext, id: StakeholderSendId, at: string): void {
  const row = guarded(ctx, id, 'keep waiting', [SendState.Sent]);
  change(ctx, row, {
    returnedAt: null,
    returnedReason: null,
    asked: null,
    remindedAt: null,
    waitStartedAt: at,
  });
}

/** The sorting cursor after `throughTs`, or unchanged when it is already past it. */
function handledThrough(row: SendRow, throughTs: string): string {
  return row.handledThroughTs !== null && compareTsText(throughTs, row.handledThroughTs) <= 0
    ? row.handledThroughTs
    : throughTs;
}

/** A reply sorted as chatter: the sorting cursor moves forward, and the send stays out. */
export function markHandled(ctx: WriteContext, id: StakeholderSendId, throughTs: string): void {
  const row = guarded(ctx, id, 'handle a reply', [SendState.Sent]);
  change(ctx, row, { handledThroughTs: handledThrough(row, throughTs) });
}

/** An automated answer was posted: it counts toward the send's cap, and the cursor moves forward. */
export function recordAutoAnswer(
  ctx: WriteContext,
  id: StakeholderSendId,
  throughTs: string,
): void {
  const row = guarded(ctx, id, 'record an automated answer', [SendState.Sent]);
  change(ctx, row, {
    autoAnswers: row.autoAnswers + 1,
    handledThroughTs: handledThrough(row, throughTs),
  });
}

/**
 * A question waits on the builder. A send still out is returned with reason 'asked'; one already returned
 * (asked before, or by timer or disagreement) keeps its return and reason, and `asked` is replaced.
 */
export function markAsked(
  ctx: WriteContext,
  id: StakeholderSendId,
  input: { readonly asked: AskedQuestion; readonly throughTs: string },
): void {
  const row = guarded(ctx, id, 'be asked', [SendState.Sent]);
  change(ctx, row, {
    asked: input.asked,
    handledThroughTs: handledThrough(row, input.throughTs),
    ...(row.returnedAt === null ? { returnedAt: ctx.now, returnedReason: 'asked' as const } : {}),
  });
}

/**
 * The builder replied to the question asked at `askedTs`: the question and the return clear and the timers
 * restart from `at`. A newer question has replaced it meanwhile, so nothing changes then.
 */
export function answerAsked(
  ctx: WriteContext,
  id: StakeholderSendId,
  input: { readonly askedTs: string; readonly at: string },
): void {
  const row = guarded(ctx, id, 'answer a question', [SendState.Sent]);
  if (row.asked === null) throw new ConflictError('The send has no question waiting');
  if (row.asked.ts !== input.askedTs) return;
  change(ctx, row, {
    asked: null,
    returnedAt: null,
    returnedReason: null,
    remindedAt: null,
    waitStartedAt: input.at,
  });
}

export function dropDraft(ctx: WriteContext, id: StakeholderSendId): void {
  const row = guarded(ctx, id, 'be dropped', [SendState.Draft]);
  ctx.tx
    .delete(schema.stakeholderSendPeople)
    .where(eq(schema.stakeholderSendPeople.sendId, id))
    .run();
  ctx.tx.delete(schema.stakeholderSends).where(eq(schema.stakeholderSends.id, id)).run();
  ctx.emit({
    type: EventType.StakeholderSendChanged,
    entityType: 'stakeholder_send',
    entityId: id,
    data: {
      inboxItemId: row.inboxItemId,
      workstreamIds: cardRunIds(ctx.tx, row.inboxItemId),
      state: 'dropped',
    },
  });
}

/** A card's live send sorts before any other; then the newest. */
const SEND_PREFERENCE = [
  sql`CASE WHEN ${schema.stakeholderSends.state} IN ('draft', 'sending', 'sent') THEN 0 ELSE 1 END`,
  desc(schema.stakeholderSends.createdAt),
  desc(schema.stakeholderSends.id),
] as const;

/** Cards per read of `sendsForCards`, so no read binds more variables than SQLite allows. */
const CARDS_PER_READ = 500;

/** The card's live send, or its latest if none is live: a card may get a new one after a Take Back. */
export function sendForCard(db: DbReader, inboxItemId: InboxItemId): StakeholderSendDto | null {
  const row = db
    .select()
    .from(schema.stakeholderSends)
    .where(eq(schema.stakeholderSends.inboxItemId, inboxItemId))
    .orderBy(...SEND_PREFERENCE)
    .get();
  return row ? toDto(row, peopleOf(db, row.id)) : null;
}

/**
 * `sendForCard` for many cards in a fixed number of reads: the sends of all of them, then the people of
 * the chosen ones. A card with no send is absent from the map.
 */
export function sendsForCards(
  db: DbReader,
  inboxItemIds: readonly InboxItemId[],
): Map<InboxItemId, StakeholderSendDto> {
  const chosen = new Map<InboxItemId, SendRow>();
  for (let from = 0; from < inboxItemIds.length; from += CARDS_PER_READ) {
    const rows = db
      .select()
      .from(schema.stakeholderSends)
      .where(
        inArray(
          schema.stakeholderSends.inboxItemId,
          inboxItemIds.slice(from, from + CARDS_PER_READ),
        ),
      )
      .orderBy(...SEND_PREFERENCE)
      .all();
    // Rows come best first, so the first of a card is the one `sendForCard` would pick.
    for (const row of rows) if (!chosen.has(row.inboxItemId)) chosen.set(row.inboxItemId, row);
  }
  const people = new Map<StakeholderSendId, SendPersonInput[]>();
  const sendIds = [...chosen.values()].map((row) => row.id);
  for (let from = 0; from < sendIds.length; from += CARDS_PER_READ) {
    const rows = db
      .select()
      .from(schema.stakeholderSendPeople)
      .where(
        inArray(schema.stakeholderSendPeople.sendId, sendIds.slice(from, from + CARDS_PER_READ)),
      )
      .orderBy(asc(schema.stakeholderSendPeople.position))
      .all();
    for (const row of rows) {
      const of = people.get(row.sendId);
      if (of) of.push(personInput(row));
      else people.set(row.sendId, [personInput(row)]);
    }
  }
  return new Map(
    [...chosen].map(([card, row]) => [card, toDto(row, people.get(row.id) ?? [])] as const),
  );
}

function toOpen(db: DbReader, row: SendRow): OpenSendRow | null {
  const { channelId, threadTs, messageTs, lastReadTs, sentAt, waitStartedAt } = row;
  if (
    channelId === null ||
    threadTs === null ||
    messageTs === null ||
    lastReadTs === null ||
    sentAt === null ||
    waitStartedAt === null
  )
    return null;
  return {
    id: row.id,
    inboxItemId: row.inboxItemId,
    teamId: row.teamId,
    people: peopleOf(db, row.id),
    channelId,
    threadTs,
    messageTs,
    lastReadTs,
    movedFrom: row.movedFrom,
    sentAt,
    waitStartedAt,
    remindedAt: row.remindedAt,
    returnedAt: row.returnedAt,
    returnedReason: row.returnedReason,
    handledThroughTs: row.handledThroughTs,
    autoAnswers: row.autoAnswers,
    asked: row.asked,
    proposal: row.proposal,
    settledThroughTs: row.settledThroughTs,
    askedWhichWayAt: row.askedWhichWayAt,
    askedWhichWayTs: row.askedWhichWayTs,
    approvalSeenAt: row.approvalSeenAt,
    approvalBy: row.approvalBy,
    loneReplyPendingSince: row.loneReplyPendingSince,
  };
}

/** The card a send belongs to and the text it posts, for the post that recovery repeats. */
export function sendSummary(
  db: DbReader,
  id: StakeholderSendId,
): { inboxItemId: InboxItemId; text: string; byBuilder: boolean } {
  const row = getRow(db, id);
  return {
    inboxItemId: row.inboxItemId,
    text: row.text,
    byBuilder: row.textSha256 === BUILDER_EDITED,
  };
}

/** Every thread a send used, the current one first and then the one it moved from. */
export function sendThreadsOf(
  db: DbReader,
  id: StakeholderSendId,
): { channelId: string; threadTs: string }[] {
  const row = getRow(db, id);
  const threads: { channelId: string; threadTs: string }[] = [];
  if (row.channelId !== null && row.threadTs !== null)
    threads.push({ channelId: row.channelId, threadTs: row.threadTs });
  if (row.movedFrom)
    threads.push({ channelId: row.movedFrom.channelId, threadTs: row.movedFrom.threadTs });
  return threads;
}

/**
 * Where each send's own part of a thread begins, whatever state it is in: the `ts` of its question in that
 * thread, or of the question it left behind when it moved. A question already answered still ends the part
 * before it, so a reply to it is never read as an answer to an earlier one.
 */
export function threadStarts(db: DbReader, channelId: string, threadTs: string): string[] {
  return db
    .select({
      messageTs: schema.stakeholderSends.messageTs,
      channelId: schema.stakeholderSends.channelId,
      threadTs: schema.stakeholderSends.threadTs,
      movedFrom: schema.stakeholderSends.movedFrom,
    })
    .from(schema.stakeholderSends)
    .where(
      sql`(${schema.stakeholderSends.channelId} = ${channelId} AND ${schema.stakeholderSends.threadTs} = ${threadTs})
        OR (json_extract(${schema.stakeholderSends.movedFrom}, '$.channelId') = ${channelId}
          AND json_extract(${schema.stakeholderSends.movedFrom}, '$.threadTs') = ${threadTs})`,
    )
    .all()
    .flatMap((row) => {
      if (row.channelId === channelId && row.threadTs === threadTs && row.messageTs !== null)
        return [row.messageTs];
      return row.movedFrom ? [row.movedFrom.messageTs] : [];
    });
}

/** Every send waiting for an answer, oldest first; with `teamId`, only that workspace's. */
export function openSends(db: DbReader, teamId?: string): OpenSendRow[] {
  return db
    .select()
    .from(schema.stakeholderSends)
    .where(
      and(
        eq(schema.stakeholderSends.state, SendState.Sent),
        teamId === undefined ? undefined : eq(schema.stakeholderSends.teamId, teamId),
      ),
    )
    .orderBy(asc(schema.stakeholderSends.sentAt), asc(schema.stakeholderSends.id))
    .all()
    .flatMap((row) => toOpen(db, row) ?? []);
}

/** Open sends in a channel's thread, whether it is their current thread or the one they moved from. */
export function sendsInThread(db: DbReader, channelId: string, threadTs: string): OpenSendRow[] {
  return openSends(db).filter(
    (s) =>
      (s.channelId === channelId && s.threadTs === threadTs) ||
      (s.movedFrom?.channelId === channelId && s.movedFrom.threadTs === threadTs),
  );
}

/** Every draft, with the card it belongs to, for the start sweep. */
export function draftSends(db: DbReader): { id: StakeholderSendId; inboxItemId: InboxItemId }[] {
  return db
    .select({ id: schema.stakeholderSends.id, inboxItemId: schema.stakeholderSends.inboxItemId })
    .from(schema.stakeholderSends)
    .where(eq(schema.stakeholderSends.state, SendState.Draft))
    .all();
}

/** Sends whose post was started and not finished, for the recovery pass; with `teamId`, one workspace's. */
export function sendingSends(
  db: DbReader,
  teamId?: string,
): {
  id: StakeholderSendId;
  teamId: string | null;
  channelId: string | null;
  threadTs: string | null;
  startedAt: string;
}[] {
  return db
    .select()
    .from(schema.stakeholderSends)
    .where(
      and(
        eq(schema.stakeholderSends.state, SendState.Sending),
        teamId === undefined ? undefined : eq(schema.stakeholderSends.teamId, teamId),
      ),
    )
    .all()
    .flatMap((r) =>
      r.startedAt === null
        ? []
        : [
            {
              id: r.id,
              teamId: r.teamId,
              channelId: r.channelId,
              threadTs: r.threadTs,
              startedAt: r.startedAt,
            },
          ],
    );
}

/** Draft, sending and sent sends of a workspace or of a project's cards, with the team each was drafted in. */
export function liveSendsWhere(
  db: DbReader,
  filter: { readonly teamId: string } | { readonly projectId: ProjectId },
): { id: StakeholderSendId; inboxItemId: InboxItemId; state: SendState; teamId: string | null }[] {
  const scope =
    'teamId' in filter
      ? eq(schema.stakeholderSends.teamId, filter.teamId)
      : eq(schema.inboxItems.projectId, filter.projectId);
  return db
    .select({
      id: schema.stakeholderSends.id,
      inboxItemId: schema.stakeholderSends.inboxItemId,
      state: schema.stakeholderSends.state,
      teamId: schema.stakeholderSends.teamId,
    })
    .from(schema.stakeholderSends)
    .innerJoin(schema.inboxItems, eq(schema.inboxItems.id, schema.stakeholderSends.inboxItemId))
    .where(
      and(
        inArray(schema.stakeholderSends.state, [
          SendState.Draft,
          SendState.Sending,
          SendState.Sent,
        ]),
        scope,
      ),
    )
    .all();
}

/**
 * The thread a question for these people on this task joins: the newest thread whose recipients are
 * exactly these people and whose card was asked by a run of the task. Only threads of sends in `teamId`
 * sent at or after `since` (the workspace's `botSince`; null: none joinable) count. `reviewed` says the
 * builder released a hold in it, so a follow-up skips review.
 */
export function latestThreadFor(
  db: DbReader,
  recipients: readonly PersonId[],
  taskId: TaskId,
  teamId: string,
  since: string | null,
): { channelId: string; threadTs: string; reviewed: boolean } | null {
  if (since === null) return null;
  const wanted = [...recipients].sort().join(',');
  const rows = db
    .select({ send: schema.stakeholderSends, targets: schema.inboxItems.targets })
    .from(schema.stakeholderSends)
    .innerJoin(schema.inboxItems, eq(schema.inboxItems.id, schema.stakeholderSends.inboxItemId))
    .where(
      and(
        inArray(schema.stakeholderSends.state, [SendState.Sent, SendState.Answered]),
        isNotNull(schema.stakeholderSends.threadTs),
        eq(schema.stakeholderSends.teamId, teamId),
        gte(schema.stakeholderSends.sentAt, since),
      ),
    )
    .orderBy(desc(schema.stakeholderSends.sentAt), desc(schema.stakeholderSends.id))
    .all();
  const threads = new Map<string, boolean>();
  for (const { send, targets } of rows) {
    if (send.channelId === null || send.threadTs === null) continue;
    const onTask = targets.some((t) => taskOf(db, t.workstreamId) === taskId);
    if (!onTask) continue;
    const people = peopleOf(db, send.id)
      .filter((p) => p.recipient)
      .flatMap((p) => p.personId ?? [])
      .sort()
      .join(',');
    if (people !== wanted) continue;
    const key = `${send.channelId}\u0000${send.threadTs}`;
    threads.set(key, (threads.get(key) ?? false) || send.reviewed);
  }
  const first = rows.find(({ send }) =>
    threads.has(`${send.channelId ?? ''}\u0000${send.threadTs ?? ''}`),
  );
  if (!first?.send.channelId || !first.send.threadTs) return null;
  const reviewed = threads.get(`${first.send.channelId}\u0000${first.send.threadTs}`) ?? false;
  return { channelId: first.send.channelId, threadTs: first.send.threadTs, reviewed };
}

function taskOf(db: DbReader, workstreamId: WorkstreamId): TaskId | undefined {
  return db
    .select({ taskId: schema.workstreams.taskId })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.id, workstreamId))
    .get()?.taskId;
}

/** New threads sent to a person in a workspace since `since`; a failed send, a follow-up, a move or a reminder is never one. */
export function newThreadsSince(
  db: DbReader,
  personId: PersonId,
  teamId: string,
  since: string,
): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.stakeholderSends)
    .innerJoin(
      schema.stakeholderSendPeople,
      eq(schema.stakeholderSendPeople.sendId, schema.stakeholderSends.id),
    )
    .where(
      and(
        eq(schema.stakeholderSendPeople.personId, personId),
        eq(schema.stakeholderSendPeople.recipient, true),
        eq(schema.stakeholderSends.newThread, true),
        eq(schema.stakeholderSends.teamId, teamId),
        // A send counts from the moment it is reserved, so two cards decided at once cannot both pass.
        ne(schema.stakeholderSends.state, SendState.Draft),
        ne(schema.stakeholderSends.state, SendState.Failed),
        gte(
          sql`coalesce(${schema.stakeholderSends.sentAt}, ${schema.stakeholderSends.startedAt})`,
          since,
        ),
      ),
    )
    .get();
  return row?.n ?? 0;
}
