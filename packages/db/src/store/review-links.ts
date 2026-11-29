import {
  ConflictError,
  mintId,
  NotFoundError,
  ReviewGenerationState,
  ReviewLinkState,
  ReviewNoteStatus,
  type ProjectId,
  type ReviewLabel,
  type ReviewLinkDto,
  type ReviewLinkId,
  type ReviewNoteId,
  type ReviewSendId,
} from '@10db/contracts';
import { and, asc, count, countDistinct, eq, ne, sql } from 'drizzle-orm';
import type { SQLiteUpdateSetSource } from 'drizzle-orm/sqlite-core';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

// Review links, their generations and the notes pulled for them (review loop spec §8). No function here
// takes a link's secret: the row holds only its SHA-256, which the caller computes.

export type ReviewLinkRow = typeof schema.reviewLinks.$inferSelect;
export type ReviewGenerationRow = typeof schema.reviewGenerations.$inferSelect;
export type ReviewNoteRow = typeof schema.reviewNotes.$inferSelect;
export type { ReviewLinkCommands } from '../schema';

/** What the builder's clients see of a link: never its secret's hash, its commands or its quota. */
export function toReviewLinkDto(row: ReviewLinkRow): ReviewLinkDto {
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
    following: row.following,
    passwordSet: row.passwordSet,
    liveGeneration: row.liveGeneration,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    endedAt: row.endedAt,
    routerToldAt: row.routerToldAt,
  };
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
>;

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

/** The generation whose worktree is at `path`, a real path; a worktree is its generation's until the row lets it go. */
export function findReviewGenerationByWorktree(
  db: DbReader,
  path: string,
): ReviewGenerationRow | undefined {
  return db
    .select()
    .from(schema.reviewGenerations)
    .where(eq(schema.reviewGenerations.worktree, path))
    .get();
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
    .set({ ...change, updatedAt: w.now })
    .where(and(eq(schema.reviewLinks.id, id), ne(schema.reviewLinks.state, ReviewLinkState.Ended)))
    .run();
  if (result.changes === 0 && getReviewLink(w.tx, id) === null)
    throw new NotFoundError('review link', id);
  return result.changes > 0;
}

export type ReviewGenerationPatch = Partial<
  Pick<
    ReviewGenerationRow,
    | 'state'
    | 'port'
    | 'host'
    | 'cookies'
    | 'worktree'
    | 'reviewSha'
    | 'keptSha'
    | 'throughTurn'
    | 'builtAt'
    | 'liveAt'
    | 'endedAt'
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
  return result.changes > 0;
}

/** Ended, keeping the time it first ended. */
export function endReviewLink(w: WriteContext, id: ReviewLinkId): ReviewLinkRow {
  return updateLink(w, id, {
    state: ReviewLinkState.Ended,
    endedAt: sql`coalesce(${schema.reviewLinks.endedAt}, ${w.now})`,
  });
}

export function markReviewLinkRouterTold(w: WriteContext, id: ReviewLinkId): ReviewLinkRow {
  return updateLink(w, id, { routerToldAt: w.now });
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
  return result.changes > 0;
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
