import {
  AreaRole,
  ConflictError,
  EventType,
  InboxKind,
  InboxState,
  mintId,
  NotFoundError,
  pageLabel,
  ReviewCropState,
  ReviewGenerationState,
  ReviewLinkProgress,
  ReviewLinkState,
  ReviewNoteStatus,
  type InboxItemId,
  type PassId,
  type ProjectId,
  type ReviewLabel,
  type ReviewLinkDto,
  type ReviewLinkId,
  type ReviewNoteId,
  type ReviewSendId,
  type TaskId,
  type TaskScreenId,
} from '@10db/contracts';
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  isNotNull,
  isNull,
  inArray,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';
import type { SQLiteUpdateSetSource } from 'drizzle-orm/sqlite-core';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

// Review links, their generations and the notes pulled for them (review loop spec §8). No function here
// takes a link's secret: the row holds only its SHA-256, which the caller computes.

export type ReviewLinkRow = typeof schema.reviewLinks.$inferSelect;
export type ReviewGenerationRow = typeof schema.reviewGenerations.$inferSelect;
export type ReviewNoteRow = typeof schema.reviewNotes.$inferSelect;
export type { ReviewLinkCommands } from '../schema';

/** Where a link whose app is coming up is, from its newest generation's row; null for one that shows its page. */
function progressOf(db: DbReader, row: ReviewLinkRow): ReviewLinkProgress | null {
  if (row.state !== ReviewLinkState.Creating && row.state !== ReviewLinkState.Ready) return null;
  const newest = db
    .select()
    .from(schema.reviewGenerations)
    .where(eq(schema.reviewGenerations.linkId, row.id))
    .orderBy(desc(schema.reviewGenerations.number))
    .get();
  // A Ready link whose generation is not Live is starting over.
  if (row.state === ReviewLinkState.Ready && newest?.state === ReviewGenerationState.Live)
    return null;
  if (newest?.reviewSha == null) return ReviewLinkProgress.Copying;
  if (newest.builtAt === null) return ReviewLinkProgress.Building;
  if (newest.state !== ReviewGenerationState.Live) return ReviewLinkProgress.Starting;
  return ReviewLinkProgress.Checking;
}

/** The task's page area's label, else the task's title. */
function pageLabelOf(db: DbReader, row: ReviewLinkRow): string {
  const task = db
    .select({ title: schema.tasks.title, areas: schema.tasks.areas })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, row.taskId))
    .get();
  if (task === undefined) return '';
  const project = db
    .select({ areas: schema.projects.areas })
    .from(schema.projects)
    .where(eq(schema.projects.id, row.projectId))
    .get();
  const page = project?.areas.find((a) => a.role === AreaRole.Page && task.areas.includes(a.name));
  return page === undefined ? task.title : pageLabel(page);
}

/** The link's open Feedback card, if the builder has one waiting. */
function feedbackCardOf(db: DbReader, linkId: ReviewLinkId): InboxItemId | null {
  return (
    db
      .select({ id: schema.inboxItems.id })
      .from(schema.inboxItems)
      .where(
        and(
          eq(schema.inboxItems.kind, InboxKind.Feedback),
          eq(schema.inboxItems.state, InboxState.Open),
          sql`json_extract(${schema.inboxItems.detail}, '$.linkId') = ${linkId}`,
        ),
      )
      .get()?.id ?? null
  );
}

/** Compare the captured turn with this page in this pass. This says nothing about hand edits. */
function hasLaterTurns(db: DbReader, row: ReviewLinkRow): boolean {
  if (row.liveGeneration === null) return false;
  const generation = db
    .select({ through: schema.reviewGenerations.throughTurn })
    .from(schema.reviewGenerations)
    .where(
      and(
        eq(schema.reviewGenerations.linkId, row.id),
        eq(schema.reviewGenerations.number, row.liveGeneration),
      ),
    )
    .get();
  if (generation === undefined) return false;
  const latest = db
    .select({ id: schema.passTurns.id })
    .from(schema.passTurns)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.passTurns.workstreamId))
    .innerJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(
      and(
        eq(schema.passTurns.taskId, row.taskId),
        eq(schema.batches.passId, row.passId),
        isNotNull(schema.passTurns.settledAt),
      ),
    )
    .orderBy(desc(schema.passTurns.seq))
    .limit(1)
    .get();
  return latest !== undefined && latest.id !== generation.through;
}

/**
 * What the builder's clients see of a link: never its secret's hash, its commands, its quota or its
 * address. `progress` is read from its newest generation, `pageLabel` from the task's page area,
 * `openNotes` by count, `feedbackCardId` from the link's open Feedback card.
 */
export function toReviewLinkDto(db: DbReader, row: ReviewLinkRow): ReviewLinkDto {
  return {
    id: row.id,
    projectId: row.projectId,
    passId: row.passId,
    taskId: row.taskId,
    route: row.route,
    name: row.name,
    label: row.label,
    hostname: row.hostname,
    state: row.state,
    failure: row.failure,
    // Old rows defaulted to true, though a link has always served its captured build.
    following: false,
    hasLaterTurns: hasLaterTurns(db, row),
    passwordSet: row.passwordSet,
    liveGeneration: row.liveGeneration,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    endedAt: row.endedAt,
    routerToldAt: row.routerToldAt,
    progress: progressOf(db, row),
    pageLabel: pageLabelOf(db, row),
    openNotes: countOpenReviewNotes(db, row.id),
    feedbackCardId: feedbackCardOf(db, row.id),
  };
}

function countOpenReviewNotes(db: DbReader, linkId: ReviewLinkId): number {
  return (
    db
      .select({ n: count() })
      .from(schema.reviewNotes)
      .where(and(eq(schema.reviewNotes.linkId, linkId), isNull(schema.reviewNotes.closedAt)))
      .get()?.n ?? 0
  );
}

/** Tells the builder's clients a link, a generation or a note of it changed; the event carries no address. */
function emitChanged(w: WriteContext, linkId: ReviewLinkId, projectId: ProjectId): void {
  w.emit({
    type: EventType.ReviewLinkChanged,
    entityType: 'review_link',
    entityId: linkId,
    data: { linkId, projectId },
  });
}

function emitChangedFor(w: WriteContext, linkId: ReviewLinkId): void {
  const link = getReviewLink(w.tx, linkId);
  if (link !== null) emitChanged(w, link.id, link.projectId);
}

/** Tells the builder's clients that a link's app went away or came back, which no row says. */
export function reviewLinkMoved(w: WriteContext, linkId: ReviewLinkId): void {
  emitChangedFor(w, linkId);
}

export type NewReviewLink = Required<
  Pick<
    typeof schema.reviewLinks.$inferInsert,
    | 'projectId'
    | 'passId'
    | 'taskId'
    | 'route'
    | 'name'
    | 'stakeholderId'
    | 'label'
    | 'hostname'
    | 'secretHash'
    | 'passwordSet'
    | 'commands'
    | 'adapter'
    | 'expiresAt'
  >
> & { url: string };

/** Stores a link Creating with its generation 1 Queued; its quota counts from now. */
export function insertReviewLink(
  w: WriteContext,
  input: NewReviewLink,
): { link: ReviewLinkRow; generation: ReviewGenerationRow } {
  if (getReviewLinkByLabel(w.tx, input.label) !== null)
    throw new ConflictError(`A review link already has the label ${input.label}`);
  const link = w.tx
    .insert(schema.reviewLinks)
    .values({
      ...input,
      id: mintId('ReviewLink'),
      state: ReviewLinkState.Creating,
      following: false,
      quotaFrom: w.now,
      createdAt: w.now,
      updatedAt: w.now,
    })
    .returning()
    .get();
  const generation = w.tx
    .insert(schema.reviewGenerations)
    .values({
      id: mintId('ReviewGeneration'),
      linkId: link.id,
      number: 1,
      state: ReviewGenerationState.Queued,
      createdAt: w.now,
      updatedAt: w.now,
    })
    .returning()
    .get();
  emitChanged(w, link.id, link.projectId);
  return { link, generation };
}

export function getReviewLink(db: DbReader, id: ReviewLinkId): ReviewLinkRow | null {
  return db.select().from(schema.reviewLinks).where(eq(schema.reviewLinks.id, id)).get() ?? null;
}

export function getReviewLinkByLabel(db: DbReader, label: ReviewLabel): ReviewLinkRow | null {
  return (
    db.select().from(schema.reviewLinks).where(eq(schema.reviewLinks.label, label)).get() ?? null
  );
}

/** Every link, oldest first; one project's when `projectId` is given. */
export function listReviewLinks(db: DbReader, projectId: ProjectId | null): ReviewLinkRow[] {
  return db
    .select()
    .from(schema.reviewLinks)
    .where(projectId === null ? undefined : eq(schema.reviewLinks.projectId, projectId))
    .orderBy(asc(schema.reviewLinks.createdAt), asc(schema.reviewLinks.id))
    .all();
}

/** Every link that hasn't ended, Failed ones included, oldest first. */
export function listUnendedReviewLinks(db: DbReader): ReviewLinkRow[] {
  return db
    .select()
    .from(schema.reviewLinks)
    .where(ne(schema.reviewLinks.state, ReviewLinkState.Ended))
    .orderBy(asc(schema.reviewLinks.createdAt), asc(schema.reviewLinks.id))
    .all();
}

export function listReviewGenerations(db: DbReader, linkId: ReviewLinkId): ReviewGenerationRow[] {
  return db
    .select()
    .from(schema.reviewGenerations)
    .where(eq(schema.reviewGenerations.linkId, linkId))
    .orderBy(asc(schema.reviewGenerations.number))
    .all();
}

function updateLink(
  w: WriteContext,
  id: ReviewLinkId,
  set: SQLiteUpdateSetSource<typeof schema.reviewLinks>,
): ReviewLinkRow {
  const row = w.tx
    .update(schema.reviewLinks)
    .set({ ...set, updatedAt: w.now })
    .where(eq(schema.reviewLinks.id, id))
    .returning()
    .all()[0];
  if (row === undefined) throw new NotFoundError('review link', id);
  emitChanged(w, row.id, row.projectId);
  return row;
}

/**
 * A link's state with why it failed or broke (null for neither), and the generation it serves. Ended is
 * final: a link that has ended is left as it is, so a build finishing after a Revoke can't bring it back.
 * Answers whether it wrote.
 */
export function setReviewLinkState(
  w: WriteContext,
  id: ReviewLinkId,
  change: { state: ReviewLinkState; failure: string | null; liveGeneration?: number | null },
): boolean {
  const result = w.tx
    .update(schema.reviewLinks)
    .set({
      ...change,
      ...(change.state === ReviewLinkState.Failed || change.state === ReviewLinkState.Ended
        ? { url: null }
        : {}),
      updatedAt: w.now,
    })
    .where(and(eq(schema.reviewLinks.id, id), ne(schema.reviewLinks.state, ReviewLinkState.Ended)))
    .run();
  if (result.changes === 0 && getReviewLink(w.tx, id) === null)
    throw new NotFoundError('review link', id);
  if (result.changes > 0) emitChangedFor(w, id);
  return result.changes > 0;
}

export type ReviewGenerationPatch = Partial<
  Pick<
    ReviewGenerationRow,
    'state' | 'reviewSha' | 'keptSha' | 'throughTurn' | 'builtAt' | 'liveAt' | 'endedAt'
  >
>;

/** As `setReviewLinkState`, Ended is final for a generation; answers whether it wrote. */
export function setReviewGeneration(
  w: WriteContext,
  linkId: ReviewLinkId,
  number: number,
  patch: ReviewGenerationPatch,
): boolean {
  const generation = and(
    eq(schema.reviewGenerations.linkId, linkId),
    eq(schema.reviewGenerations.number, number),
  );
  const result = w.tx
    .update(schema.reviewGenerations)
    .set({ ...patch, updatedAt: w.now })
    .where(and(generation, ne(schema.reviewGenerations.state, ReviewGenerationState.Ended)))
    .run();
  if (
    result.changes === 0 &&
    w.tx
      .select({ id: schema.reviewGenerations.id })
      .from(schema.reviewGenerations)
      .where(generation)
      .get() === undefined
  )
    throw new NotFoundError('review generation', `${linkId}/${String(number)}`);
  if (result.changes > 0) emitChangedFor(w, linkId);
  return result.changes > 0;
}

/** Ended, keeping the time it first ended; the address goes with it. */
export function endReviewLink(w: WriteContext, id: ReviewLinkId): ReviewLinkRow {
  return updateLink(w, id, {
    state: ReviewLinkState.Ended,
    url: null,
    endedAt: sql`coalesce(${schema.reviewLinks.endedAt}, ${w.now})`,
  });
}

export function markReviewLinkRouterTold(w: WriteContext, id: ReviewLinkId): ReviewLinkRow {
  return updateLink(w, id, { routerToldAt: w.now });
}

/** The hash, the epoch and the address in one write. */
export function setReviewLinkSecret(
  w: WriteContext,
  id: ReviewLinkId,
  secret: { secretHash: string; epoch: number; url: string },
): ReviewLinkRow {
  // As Ended is final for a state, an address is never written back onto a link that ended or failed.
  const row = w.tx
    .update(schema.reviewLinks)
    .set({ ...secret, updatedAt: w.now })
    .where(
      and(
        eq(schema.reviewLinks.id, id),
        notInArray(schema.reviewLinks.state, [ReviewLinkState.Ended, ReviewLinkState.Failed]),
      ),
    )
    .returning()
    .all()[0];
  if (row === undefined) {
    const current = getReviewLink(w.tx, id);
    if (current === null) throw new NotFoundError('review link', id);
    return current;
  }
  emitChanged(w, row.id, row.projectId);
  return row;
}

export function setReviewLinkEpoch(
  w: WriteContext,
  id: ReviewLinkId,
  epoch: number,
): ReviewLinkRow {
  return updateLink(w, id, { epoch });
}

export function setReviewLinkExpiry(
  w: WriteContext,
  id: ReviewLinkId,
  expiresAt: string,
): ReviewLinkRow {
  return updateLink(w, id, { expiresAt });
}

/**
 * Begins a new count at `quotaFrom`: what the door counted since the last one joins `bytes_used`, and the
 * door counts the label from zero again.
 */
export function foldReviewLinkQuota(
  w: WriteContext,
  id: ReviewLinkId,
  quotaFrom: string,
): ReviewLinkRow {
  return updateLink(w, id, {
    bytesUsed: sql`${schema.reviewLinks.bytesUsed} + ${schema.reviewLinks.bytesRun}`,
    bytesRun: 0,
    quotaFrom,
  });
}

/** A new day's count: nothing used, and the door counts the label from zero at `quotaFrom`. */
export function restartReviewLinkQuota(
  w: WriteContext,
  id: ReviewLinkId,
  quotaFrom: string,
): ReviewLinkRow {
  return updateLink(w, id, { bytesUsed: 0, bytesRun: 0, quotaFrom });
}

/**
 * The door's count for the run that began at `quotaFrom`. A count for an earlier run, or one lower than a
 * count already stored, changes nothing; answers whether the count is for the current run.
 */
export function setReviewLinkBytesRun(
  w: WriteContext,
  id: ReviewLinkId,
  quotaFrom: string,
  bytes: number,
): boolean {
  const result = w.tx
    .update(schema.reviewLinks)
    .set({ bytesRun: sql`max(${schema.reviewLinks.bytesRun}, ${bytes})`, updatedAt: w.now })
    .where(and(eq(schema.reviewLinks.id, id), eq(schema.reviewLinks.quotaFrom, quotaFrom)))
    .run();
  return result.changes > 0;
}

export type NewReviewNote = Required<
  Pick<
    typeof schema.reviewNotes.$inferInsert,
    'id' | 'linkId' | 'sendId' | 'generation' | 'route' | 'pick' | 'text' | 'receivedAt' | 'late'
  >
>;

/** Stores a pulled note Received unless its id is a row already; answers whether it was new. */
export function insertReviewNote(w: WriteContext, note: NewReviewNote): boolean {
  const result = w.tx
    .insert(schema.reviewNotes)
    .values({
      ...note,
      state: ReviewNoteStatus.Received,
      createdAt: w.now,
      updatedAt: w.now,
    })
    .onConflictDoNothing({ target: schema.reviewNotes.id })
    .run();
  if (result.changes > 0) emitChangedFor(w, note.linkId);
  return result.changes > 0;
}

/** Every note the Mac holds for a link, oldest first. */
export function listReviewNotes(db: DbReader, linkId: ReviewLinkId): ReviewNoteRow[] {
  return db
    .select()
    .from(schema.reviewNotes)
    .where(eq(schema.reviewNotes.linkId, linkId))
    .orderBy(asc(schema.reviewNotes.receivedAt), asc(schema.reviewNotes.id))
    .all();
}

/** The link's notes the builder hasn't sent on or closed, oldest first. */
export function listOpenReviewNotes(db: DbReader, linkId: ReviewLinkId): ReviewNoteRow[] {
  return db
    .select()
    .from(schema.reviewNotes)
    .where(and(eq(schema.reviewNotes.linkId, linkId), isNull(schema.reviewNotes.closedAt)))
    .orderBy(asc(schema.reviewNotes.receivedAt), asc(schema.reviewNotes.id))
    .all();
}

/** Closes the named notes that are the link's and open, or every open one; answers how many it closed. */
export function closeReviewNotes(
  w: WriteContext,
  linkId: ReviewLinkId,
  ids: readonly ReviewNoteId[] | 'all',
): number {
  const open = and(eq(schema.reviewNotes.linkId, linkId), isNull(schema.reviewNotes.closedAt));
  const result = w.tx
    .update(schema.reviewNotes)
    .set({ closedAt: w.now, updatedAt: w.now })
    .where(ids === 'all' ? open : and(open, inArray(schema.reviewNotes.id, [...ids])))
    .run();
  if (result.changes > 0) emitChangedFor(w, linkId);
  return result.changes;
}

/**
 * Close exactly the selected notes with a builder message. Throwing rolls the whole write back if
 * another window got there first, any note belongs to another page, or the selection repeats an id.
 * Undo only when that same message was removed before delivery. A retired link may have been pruned.
 */
export function changeMessageNotes(
  w: WriteContext,
  page: { readonly taskId: TaskId; readonly passId: PassId },
  ids: readonly ReviewNoteId[],
  action: 'send' | 'restore',
): ReviewLinkRow[] {
  if (ids.length === 0) return [];
  const changed = w.tx
    .update(schema.reviewNotes)
    .set({ closedAt: action === 'send' ? w.now : null, updatedAt: w.now })
    .where(
      and(
        inArray(schema.reviewNotes.id, [...ids]),
        action === 'send' ? isNull(schema.reviewNotes.closedAt) : undefined,
      ),
    )
    .returning({ linkId: schema.reviewNotes.linkId })
    .all();
  if (action === 'send' && changed.length !== ids.length)
    throw new ConflictError(
      'A review note is no longer open. Check the remaining notes and send again.',
    );
  return [...new Set(changed.map((n) => n.linkId))].map((id) => {
    const link = getReviewLink(w.tx, id);
    if (link === null || link.passId !== page.passId || link.taskId !== page.taskId)
      throw new ConflictError('These notes belong to a different Workbench page or pass.');
    emitChanged(w, id, link.projectId);
    return link;
  });
}

export function setReviewNoteCrop(
  w: WriteContext,
  id: ReviewNoteId,
  crop: { state: ReviewCropState; screenId: TaskScreenId | null },
): void {
  const row = w.tx
    .update(schema.reviewNotes)
    .set({ cropState: crop.state, cropId: crop.screenId, updatedAt: w.now })
    .where(eq(schema.reviewNotes.id, id))
    .returning({ linkId: schema.reviewNotes.linkId })
    .all()[0];
  if (row === undefined) throw new NotFoundError('review note', id);
  emitChangedFor(w, row.linkId);
}

/** Each serving link's Pending notes, oldest first. */
export function listPendingCrops(db: DbReader): ReviewNoteRow[] {
  return db
    .select({ note: schema.reviewNotes })
    .from(schema.reviewNotes)
    .innerJoin(schema.reviewLinks, eq(schema.reviewLinks.id, schema.reviewNotes.linkId))
    .where(
      and(
        eq(schema.reviewNotes.cropState, ReviewCropState.Pending),
        eq(schema.reviewLinks.state, ReviewLinkState.Ready),
      ),
    )
    .orderBy(asc(schema.reviewNotes.receivedAt), asc(schema.reviewNotes.id))
    .all()
    .map((r) => r.note);
}

/** How many Sends the Mac holds notes of for a link, ever. */
export function countReviewLinkSends(db: DbReader, linkId: ReviewLinkId): number {
  return (
    db
      .select({ n: countDistinct(schema.reviewNotes.sendId) })
      .from(schema.reviewNotes)
      .where(eq(schema.reviewNotes.linkId, linkId))
      .get()?.n ?? 0
  );
}

export function hasReviewNote(db: DbReader, id: ReviewNoteId): boolean {
  return (
    db
      .select({ id: schema.reviewNotes.id })
      .from(schema.reviewNotes)
      .where(eq(schema.reviewNotes.id, id))
      .get() !== undefined
  );
}

/** How many notes of one Send the Mac holds for a link. */
export function countReviewSendNotes(
  db: DbReader,
  linkId: ReviewLinkId,
  sendId: ReviewSendId,
): number {
  return (
    db
      .select({ n: count() })
      .from(schema.reviewNotes)
      .where(and(eq(schema.reviewNotes.linkId, linkId), eq(schema.reviewNotes.sendId, sendId)))
      .get()?.n ?? 0
  );
}

/** Removes a link with its notes and generations. */
export function deleteReviewLink(w: WriteContext, id: ReviewLinkId): void {
  w.tx.delete(schema.reviewNotes).where(eq(schema.reviewNotes.linkId, id)).run();
  w.tx.delete(schema.reviewGenerations).where(eq(schema.reviewGenerations.linkId, id)).run();
  w.tx.delete(schema.reviewLinks).where(eq(schema.reviewLinks.id, id)).run();
}
