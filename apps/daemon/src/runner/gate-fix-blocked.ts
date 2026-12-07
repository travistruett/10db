import { ClaimKind, type ProjectId, type TaskId } from '@10db/contracts';
import {
  claimHolder,
  claimRequestsForTask,
  copyHazardNames,
  getProject,
  getTask,
  getWorkstreamRow,
  type DbReader,
} from '@10db/db';
import { fixOutcome, readUnownedFix, unownedFixAreas } from '../delivery';
import type { GateHoldOf } from './gate-foreign-owner';

/**
 * Whether a run that waited for the project's fix task for a failure could wait for ever: the task needs
 * a claim the asking run keeps, or one a gate-held run keeps, which may itself wait on the asking run. A
 * run that keeps no area (as at ship) is never waited on that way, so it may wait. The blame, the start of
 * a hold and the wait all ask this, so none of them holds where another would not.
 */
export function unownedFixBlocked(
  db: DbReader,
  holdOf: GateHoldOf,
  asker: {
    readonly projectId: ProjectId;
    readonly taskId: TaskId;
    readonly areas: readonly string[];
  },
  failure: { readonly signature: string; readonly paths: readonly string[] },
): boolean {
  if (asker.areas.length === 0) return false;
  const project = getProject(db, asker.projectId);
  // The task already filed for this failure is the one a run would wait on, whatever its areas.
  const filed = readUnownedFix(db, asker.projectId, failure.signature);
  const reused =
    filed !== null && fixOutcome(db, filed.taskId) !== 'done' ? getTask(db, filed.taskId) : null;
  const needs = claimRequestsForTask(
    reused ?? { areas: unownedFixAreas(project, failure.paths) },
    project,
  );
  const copyHazards = copyHazardNames(project);
  return needs.some((request) => {
    if (request.kind === ClaimKind.Area && asker.areas.includes(request.name)) return true;
    const holder = claimHolder(db, { projectId: asker.projectId, request, copyHazards });
    if (holder === null || holdOf(holder) === null) return false;
    const { taskId } = getWorkstreamRow(db, holder);
    return taskId !== asker.taskId && taskId !== reused?.id;
  });
}
