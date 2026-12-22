import {
  BatchId,
  BatchState,
  latestPerTask,
  WorkstreamState,
  type BatchDto,
} from '@10db/contracts';
import {
  getAppSetting,
  getBatch,
  getWorkstreamRow,
  listWorkstreamPlaces,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { isStopDue } from '../team';
import { listPaths, prCards } from './cards';
import { raiseIn } from './context';

/**
 * What marks a fix batch as a resolve step: one made to resolve the conflict between its root's pull
 * request and the base, not to fix a failing check.
 */
const Resolve = z.object({
  rootId: BatchId,
  /** The pull request's head it was made for. */
  head: z.string(),
  /** The files git could not merge. */
  paths: z.array(z.string()),
  /** A card has said it failed, so no other is raised, also once the builder dismissed that one. */
  carded: z.boolean(),
  /**
   * 10db's merge of the base into the branch for the session; null before it is made, and once the
   * branch was put back from under it.
   */
  merge: z.string().nullable(),
});
type Resolve = z.infer<typeof Resolve>;

const resolveKey = (batchId: BatchId): string => `conflict_resolve.${batchId}`;
/** The head of a root whose resolve step could not be set up: its batch row is gone. */
const refusedKey = (rootId: BatchId): string => `conflict_resolve_refused.${rootId}`;

/** Null for a batch that is not a resolve step. */
export function readConflictResolve(db: DbReader, batchId: BatchId): Resolve | null {
  // Read from the database: parsed, as at every boundary.
  return Resolve.safeParse(getAppSetting(db, resolveKey(batchId))).data ?? null;
}

export function writeConflictResolve(w: WriteContext, batchId: BatchId, resolve: Resolve): void {
  setAppSetting(w, resolveKey(batchId), resolve);
}

/** Says a card has told of this resolve step's failure; does nothing for any other batch. */
export function markResolveCarded(w: WriteContext, batchId: BatchId): void {
  const resolve = readConflictResolve(w.tx, batchId);
  if (resolve !== null) writeConflictResolve(w, batchId, { ...resolve, carded: true });
}

export function resolveRefusedAt(db: DbReader, rootId: BatchId, head: string): boolean {
  return getAppSetting(db, refusedKey(rootId)) === head;
}

/**
 * A resolve step whose copy could not be set up, in the write that deletes its row: its root's card
 * says so, and no other is made for that head. False, writing nothing, for any other batch.
 */
export function refuseResolve(w: WriteContext, batchId: BatchId, why: string): boolean {
  const resolve = readConflictResolve(w.tx, batchId);
  if (resolve === null) return false;
  const root = getBatch(w.tx, resolve.rootId);
  setAppSetting(w, refusedKey(root.id), resolve.head);
  raiseIn(
    w,
    root.projectId,
    prCards.catchUpStopped(root, { kind: 'resolve', paths: resolve.paths, why }),
  );
  return true;
}

/** Where a resolve step stands: still at work, pushed, or ended without pushing. */
export const ResolveStanding = {
  Running: 'running',
  Shipped: 'shipped',
  Failed: 'failed',
} as const;
type ResolveStanding = (typeof ResolveStanding)[keyof typeof ResolveStanding];

export function resolveStanding(db: DbReader, batch: BatchDto): ResolveStanding {
  if (batch.state === BatchState.Shipped) return ResolveStanding.Shipped;
  const over: readonly BatchState[] = [BatchState.Failed, BatchState.Closed, BatchState.Abandoned];
  const failedRun = latestPerTask(listWorkstreamPlaces(db, { batchId: batch.id })).some(
    (ws) => ws.state === WorkstreamState.Failed && !isStopDue(db, ws.id),
  );
  return over.includes(batch.state) || failedRun ? ResolveStanding.Failed : ResolveStanding.Running;
}

/** Why a resolve step that failed did, in its run's or its batch's own words. */
export function resolveFailure(db: DbReader, batch: BatchDto): string {
  const failed = latestPerTask(listWorkstreamPlaces(db, { batchId: batch.id })).find(
    (ws) => ws.state === WorkstreamState.Failed,
  );
  const reason = failed === undefined ? null : getWorkstreamRow(db, failed.id).failureReason;
  if (reason !== null) return reason;
  if (batch.failure !== null) return `It was not pushed (${batch.failure}).`;
  return failed === undefined ? 'It ended without pushing a resolution.' : 'Its run failed.';
}

/** What a card says a resolve step was to do. */
export function resolveTask(root: BatchDto): string {
  const base = root.baseBranch;
  return `merge origin/${base} into ${root.branch ?? 'the branch'}, resolve the conflicts keeping what both sides intended, run the related typecheck and tests, and push the result to the pull request`;
}

/**
 * What a card about a failed resolve step's run or ship says first: the pull request, the files and
 * what was tried. Null for any other batch.
 */
export function resolveAttempt(db: DbReader, batchId: BatchId): string | null {
  const resolve = readConflictResolve(db, batchId);
  if (resolve === null) return null;
  const root = getBatch(db, resolve.rootId);
  return `${root.prUrl ?? '(no pull request)'}\n\n10db started a session to resolve this pull request's conflict with ${root.baseBranch} in:\n${listPaths(resolve.paths)}\n\nIt was to ${resolveTask(root)}. It did not get that far.`;
}
