import { CopyId, CopyName, NotFoundError, type BatchId, type ProjectId } from '@10db/contracts';
import { eq, isNull } from 'drizzle-orm';
import * as schema from '../schema';
import { copyNameHeld, takeCopyName } from './copy-names';
import { copyIdOf } from './local-copies';
import type { DbReader, WriteContext } from './store';

/**
 * A pull-request batch's separate copy: the id and name its commands run with, and the teardown it
 * pinned at the start, as a local copy has them. It lands nothing, so it has no journal steps.
 */
export interface PullRequestCopy {
  readonly batchId: BatchId;
  readonly copyId: CopyId;
  readonly copyName: CopyName;
  readonly teardownCommand: string;
  readonly teardownSha: string | null;
  readonly retiredAt: string | null;
}

/** The row is read back through zod: its id and name are text in the database. */
function toCopy(row: typeof schema.pullRequestCopies.$inferSelect): PullRequestCopy {
  return {
    batchId: row.batchId,
    copyId: CopyId.parse(row.copyId),
    copyName: CopyName.parse(row.copyName),
    teardownCommand: row.teardownCommand,
    teardownSha: row.teardownSha,
    retiredAt: row.retiredAt,
  };
}

/** Written in the batch's own insert, so no command of the batch runs before its copy has an id. */
export function insertPullRequestCopy(
  w: WriteContext,
  copy: {
    readonly batchId: BatchId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly teardownCommand: string;
  },
): void {
  const copyId = copyIdOf(copy.batchId);
  w.tx
    .insert(schema.pullRequestCopies)
    .values({
      batchId: copy.batchId,
      copyId,
      copyName: takeCopyName(w, { projectId: copy.projectId, title: copy.title, copyId }),
      teardownCommand: copy.teardownCommand,
      teardownSha: null,
      retiredAt: null,
      updatedAt: w.now,
    })
    .run();
}

export function getPullRequestCopy(db: DbReader, batchId: BatchId): PullRequestCopy | null {
  const row = db
    .select()
    .from(schema.pullRequestCopies)
    .where(eq(schema.pullRequestCopies.batchId, batchId))
    .get();
  return row ? toCopy(row) : null;
}

function writeCopy(
  w: WriteContext,
  batchId: BatchId,
  set: Partial<typeof schema.pullRequestCopies.$inferInsert>,
): void {
  const result = w.tx
    .update(schema.pullRequestCopies)
    .set({ ...set, updatedAt: w.now })
    .where(eq(schema.pullRequestCopies.batchId, batchId))
    .run();
  if (result.changes === 0) throw new NotFoundError('pull request copy', batchId);
}

/** The commit the cut made the copy at, which its teardown runs from. */
export function pinPullRequestCopyTeardown(w: WriteContext, batchId: BatchId, sha: string): void {
  writeCopy(w, batchId, { teardownSha: sha });
}

/** The builder removed the copy without its teardown: no retirement of it runs one. */
export function skipPullRequestCopyTeardown(w: WriteContext, batchId: BatchId): void {
  writeCopy(w, batchId, { teardownSha: null });
}

/** Torn down and its worktree gone. */
export function retirePullRequestCopy(w: WriteContext, batchId: BatchId): void {
  writeCopy(w, batchId, { retiredAt: w.now });
}

/**
 * Live again: a finished batch's worktree was made again, so its commands run in the copy again and
 * its retirement tears it down again. A retired copy's name was free to take, so one a live copy
 * holds by now is replaced; the copy's id stays. A batch with no copy is left as it is.
 */
export function reopenPullRequestCopy(w: WriteContext, batchId: BatchId): void {
  const copy = getPullRequestCopy(w.tx, batchId);
  if (!copy?.retiredAt) return;
  const copyName = copyNameHeld(w.tx, copy.copyName) ? newName(w, copy) : copy.copyName;
  writeCopy(w, batchId, { retiredAt: null, copyName });
}

/** Read from the batch's row here, as the batches store imports this module. */
function newName(w: WriteContext, copy: PullRequestCopy): CopyName {
  const batch = w.tx
    .select({ projectId: schema.batches.projectId, title: schema.batches.title })
    .from(schema.batches)
    .where(eq(schema.batches.id, copy.batchId))
    .get();
  if (batch === undefined) throw new NotFoundError('batch', copy.batchId);
  return takeCopyName(w, { ...batch, copyId: copy.copyId });
}

/** Every pull-request copy not yet retired. */
export function listOpenPullRequestCopies(db: DbReader): PullRequestCopy[] {
  return db
    .select()
    .from(schema.pullRequestCopies)
    .where(isNull(schema.pullRequestCopies.retiredAt))
    .all()
    .map(toCopy);
}
