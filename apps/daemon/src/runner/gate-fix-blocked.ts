import { ClaimKind, Delivery, type BatchId, type ProjectId, type TaskId } from '@10db/contracts';
import {
  claimHolder,
  claimRequestsForTask,
  copyHazardNames,
  getBatch,
  getProject,
  getTask,
  getWorkstreamRow,
  latestWorkstreamOf,
  type ClaimRequest,
  type DbReader,
} from '@10db/db';
import { fixOutcome, readUnownedFix, unownedFixAreas } from '../delivery';
import { classifyPath } from '../guard';
import { parkedClaims } from '../mcp';
import type { GateHoldOf } from './gate-foreign-owner';

/**
 * Whether a run that waited for the project's fix task for a failure could wait for ever: the task needs
 * a claim the asking run keeps, or one a gate-held run keeps, which may itself wait on the asking run. The
 * task needs the claims for its areas, the hazards over the failing files, and any claim its run has
 * asked for and left to wait on. In pull-request delivery the task joins the asking run's batch, so a run
 * with none, or in a pass's batch, which takes only its pages, has no fix task that could start. A run that
 * keeps no claim (as at ship) is never waited on, so it may wait. The blame, the start of a hold and the
 * wait all ask this, so none of them holds where another would not.
 */
export function unownedFixBlocked(
  db: DbReader,
  holdOf: GateHoldOf,
  asker: {
    readonly projectId: ProjectId;
    readonly taskId: TaskId;
    readonly batchId?: BatchId | null;
    readonly claims: readonly ClaimRequest[];
  },
  failure: { readonly signature: string; readonly paths: readonly string[] },
): boolean {
  if (asker.claims.length === 0) return false;
  const project = getProject(db, asker.projectId);
  if (
    project.delivery === Delivery.PullRequest &&
    (asker.batchId == null || getBatch(db, asker.batchId).passId != null)
  )
    return true;
  // The task already filed for this failure is the one a run would wait on, whatever its areas.
  const filed = readUnownedFix(db, asker.projectId, failure.signature);
  const reused =
    filed !== null && fixOutcome(db, filed.taskId) !== 'done' ? getTask(db, filed.taskId) : null;
  const run = reused === null ? undefined : latestWorkstreamOf(db, reused.id);
  const hazards = failure.paths.flatMap(
    (path) => classifyPath(path, project.areas, project.hazards).hazards,
  );
  const needs: readonly ClaimRequest[] = [
    ...claimRequestsForTask(reused ?? { areas: unownedFixAreas(project, failure.paths) }, project),
    ...hazards.map((name) => ({ kind: ClaimKind.Hazard, name })),
    ...(run === undefined ? [] : parkedClaims(db, run.id)),
  ];
  const copyHazards = copyHazardNames(project);
  return needs.some((request) => {
    if (asker.claims.some((c) => c.kind === request.kind && c.name === request.name)) return true;
    const holder = claimHolder(db, { projectId: asker.projectId, request, copyHazards });
    if (holder === null || holdOf(holder) === null) return false;
    const { taskId } = getWorkstreamRow(db, holder);
    return taskId !== asker.taskId && taskId !== reused?.id;
  });
}
