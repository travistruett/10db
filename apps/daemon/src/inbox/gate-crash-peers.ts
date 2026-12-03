import type { ProjectId, WorkstreamId } from '@10db/contracts';
import { getTask, getWorkstreamRow, type WriteContext } from '@10db/db';
import { z } from 'zod';
import { openFailedCardFor } from './failed-card';
import {
  attachToGateCrashCause,
  CAUSE_CRASH_LABEL,
  crashedFoldKey,
  openGateCrashCause,
} from './gate-crash-cause';
import { withdrawCard } from './service';

/**
 * Takes the failed cards of runs that crashed the same way before the project's gate-crash card opened onto
 * it, in the caller's write. A run whose gate crashed twice with no other run seen on that line was charged
 * as its own failure and has a card of its own; once another run's crash opens the cause it was one of its
 * crashes, so it becomes a line on the card, counted, and its card closes. A run with no open failed card
 * (it was held, or has since been retried) is left alone: a held run is on the card already.
 */
export function attachCrashedPeers(
  ctx: WriteContext,
  projectId: ProjectId,
  peers: readonly WorkstreamId[],
): void {
  const cause = openGateCrashCause(ctx.tx, projectId);
  if (cause === undefined) return;
  const label =
    z.string().safeParse(cause.detail?.[CAUSE_CRASH_LABEL]).data ?? 'the check machinery';
  for (const id of peers) {
    const run = getWorkstreamRow(ctx.tx, id);
    if (run.projectId !== projectId) continue;
    const failed = openFailedCardFor(ctx.tx, run);
    if (failed === undefined) continue;
    attachToGateCrashCause(
      ctx,
      projectId,
      {
        foldKey: crashedFoldKey(id),
        line: `"${getTask(ctx.tx, run.taskId).title}": ${label}`,
      },
      { open: false },
    );
    withdrawCard(ctx, failed.id);
  }
}
