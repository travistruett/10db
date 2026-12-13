import {
  Delivery,
  PassNoticeKind,
  passHoldsTasks,
  PullRequestChecks,
  PullRequestState,
  type BatchDto,
  type BatchId,
  type PassId,
  type PullRequestStatusDto,
} from '@10db/contracts';
import {
  clearPassNotice,
  forgetPassPullRequest,
  getBatch,
  getPass,
  getPassProgress,
  getProject,
  listMergedPassBatchesWithoutRequired,
  patchBatch,
  recordPullRequestStatus,
  setPassNotice,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { PrState, type PullRequestStatus, type RequiredChecks } from '../github';
import { ghCall, type DeliveryContext } from './context';
import { storedRequired } from './required-record';

// Workbench spec §5.5, D19, D22: what the pull request watch does with a pass's pull request while
// the pass holds its tasks, and always on a `local` project, where a fix would need a copy the
// project does not allow. It only records what it reads: merged, closed, and the checks, which the
// Board shows. Failing checks are one header notice offered with Send to Agent, and no fix, catch-up,
// merge, rerun or card follows.

/** The header notice that names the failing checks of a pass's pull request. */
export const PASS_CHECKS_NOTICE = 'checks';
/** The header notice that says a pass's pull request closed without merging. */
export const PASS_PR_CLOSED_NOTICE = 'pr-closed';

/**
 * Whether the pass's own branch of the watch reads this batch's pull request: a pass's batch while
 * the pass holds its tasks, and on a `local` project always. After the close on a pull request
 * project the batch is shipped and the built watch applies.
 */
export function watchedAsPass(db: DbReader, batch: BatchDto): PassId | null {
  if (batch.passId == null) return null;
  const pass = getPass(db, batch.passId);
  if (passHoldsTasks(pass.state)) return pass.id;
  return getProject(db, batch.projectId).delivery === Delivery.PullRequest ? null : pass.id;
}

/**
 * Stores a pass's required checks on its batch, for the Board's CI line, in the caller's write and
 * only when that changes them. A closed pull request's, and a read GitHub could not answer
 * (`required` null), leave what is stored. Nothing acts on them.
 */
export function storePassRequired(
  write: WriteContext,
  batchId: BatchId,
  read: PullRequestStatus | null,
  required: RequiredChecks | null,
): void {
  if (read === null || read.state === PrState.Closed || required === null) return;
  const next = storedRequired(required, read.headSha);
  if (JSON.stringify(next) !== JSON.stringify(getBatch(write.tx, batchId).prRequired))
    patchBatch(write, batchId, { prRequired: next });
}

/**
 * Reads the required checks of a pass's pull request recorded merged without them, which no round of
 * the watch reads again. It only reads GitHub and stores the checks. `asked` holds the batches GitHub
 * has answered for, so each is asked once a run; one it could not be reached about is asked again.
 */
export async function readMergedPassChecks(
  ctx: DeliveryContext,
  asked: Set<BatchId>,
  signal: AbortSignal,
): Promise<void> {
  const byRepo = new Map<string, BatchDto[]>();
  for (const batch of listMergedPassBatchesWithoutRequired(ctx.state.db))
    if (batch.repo !== null && !asked.has(batch.id))
      byRepo.set(batch.repo, [...(byRepo.get(batch.repo) ?? []), batch]);
  for (const [repo, batches] of byRepo) {
    try {
      const reads = await ctx.gh.watchPullRequests(
        { repo, urls: batches.flatMap((batch) => batch.prUrl ?? []) },
        ghCall(ctx, signal),
      );
      if (signal.aborted) return;
      ctx.state.write((write) => {
        for (const batch of batches) {
          const found = reads.get(batch.prUrl ?? '');
          if (found !== undefined && !('error' in found))
            storePassRequired(write, batch.id, found.status, found.required);
          asked.add(batch.id);
        }
      });
    } catch (error) {
      if (signal.aborted) return;
      ctx.logger.warn(
        { repo, err: error instanceof Error ? error.message : String(error) },
        "could not read the checks of a merged pass's pull request",
      );
    }
  }
}

/**
 * Stores what the watch read of a pass's pull request, in the caller's write. One closed unmerged
 * while the pass is open is forgotten, so Open Pull Request opens another; after the close it is
 * kept, as the record of a `local` project's pass. Either way the header says so.
 */
export function recordPassPullRequest(
  write: WriteContext,
  batch: BatchDto,
  passId: PassId,
  next: PullRequestStatusDto,
  /** A later run passed every failure GitHub lists, so none stands even while checks run. */
  recovered = false,
): void {
  const pass = getPass(write.tx, passId);
  const url = batch.prUrl ?? '';
  if (next.state === PullRequestState.Closed) {
    const open = passHoldsTasks(pass.state);
    if (open) forgetPassPullRequest(write, passId);
    else recordPullRequestStatus(write, batch.id, next);
    clearPassNotice(write, passId, PASS_CHECKS_NOTICE);
    setPassNotice(write, passId, {
      id: PASS_PR_CLOSED_NOTICE,
      kind: PassNoticeKind.PrClosed,
      text: open
        ? `The pull request ${url} closed without merging. Open PR opens another.`
        : `The pull request ${url} closed without merging.`,
      sendable: false,
      cardId: null,
      at: write.now,
    });
    return;
  }
  recordPullRequestStatus(write, batch.id, next);
  if (next.state === PullRequestState.Open && next.checks === PullRequestChecks.Failing) {
    const names = next.failingChecks.map((c) => c.name);
    const text = `The pull request's checks fail: ${names.length > 0 ? names.join(', ') : 'a required check'}.`;
    const shown = getPassProgress(write.tx, passId).notices.find(
      (n) => n.id === PASS_CHECKS_NOTICE,
    );
    // The same checks failing again say nothing new.
    if (shown?.text === text) return;
    setPassNotice(write, passId, {
      id: PASS_CHECKS_NOTICE,
      kind: PassNoticeKind.Checks,
      text,
      sendable: true,
      cardId: null,
      at: write.now,
    });
    return;
  }
  // Right after a push GitHub can list no checks until the new runs appear: only a pass, a merge or a
  // later run that passed says the failing checks are gone.
  if (
    recovered ||
    next.checks === PullRequestChecks.Passing ||
    next.state === PullRequestState.Merged
  )
    clearPassNotice(write, passId, PASS_CHECKS_NOTICE);
}
