import {
  BatchFailure,
  BatchState,
  ConflictError,
  shipReadiness,
  ShipReadiness,
  WorkstreamState,
  type BatchDto,
} from '@10db/contracts';
import { getBatch, type DbReader } from '@10db/db';
import type { Git } from '../git';
import { resolveStaleCards, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { leftOut, members } from './batch-members';
import { batchCheckout } from './checkout';
import type { Shipper } from './ship';

interface BranchReadyDeps {
  readonly db: DbReader;
  readonly git: Pick<Git, 'currentBranch'>;
  readonly inbox: InboxService;
}

/**
 * Closes the batch's open wrong-branch cards when its checkout is on the batch's branch now: a
 * `branch_ready` closer. Reads the branch itself, so a checkout still off it, or one git won't read,
 * leaves every card open. Returns whether the checkout is on the branch.
 */
export async function resolveBranchReadyCards(
  deps: BranchReadyDeps,
  batch: BatchDto,
): Promise<boolean> {
  if (batch.branch === null) return false;
  const current = await deps.git.currentBranch(batchCheckout(deps.db, batch)).catch(() => null);
  if (current !== batch.branch) return false;
  resolveStaleCards(deps.db, deps.inbox, batch.projectId, (when) =>
    when.event === 'branch_ready' && when.batchId === batch.id
      ? `The checkout is on ${batch.branch ?? 'the batch branch'} again`
      : null,
  );
  return true;
}

/**
 * A batch that failed because its checkout was off its branch goes on once the branch is checked out:
 * its cards close and it is retried as Retry does, which reopens unfinished work and ships finished
 * work. Retry also ships anyway past a failed run, and ships work that was only ever cancelled; those
 * stay the builder's to press. Nothing here switches a branch.
 */
export async function resumeRestoredBatch(
  deps: BranchReadyDeps & {
    readonly shipper: Pick<Shipper, 'ship'>;
    readonly logger: Logger;
  },
  failed: BatchDto,
): Promise<void> {
  if (!(await resolveBranchReadyCards(deps, failed))) return;
  // Read again: the builder may have retried or abandoned it while git was being read.
  const batch = getBatch(deps.db, failed.id);
  if (batch.state !== BatchState.Failed || batch.failure !== BatchFailure.WrongBranch) return;
  const states = members(deps.db, batch.id)
    .filter((m) => !leftOut(m))
    .map((m) => m.state);
  const readiness = shipReadiness(states);
  if (readiness === ShipReadiness.ShipAnyway) return;
  if (readiness === ShipReadiness.Ready && !states.includes(WorkstreamState.Done)) return;
  try {
    deps.shipper.ship(batch.id);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    deps.logger.info({ batchId: batch.id, why: error.message }, 'batch not retried on its branch');
  }
}
