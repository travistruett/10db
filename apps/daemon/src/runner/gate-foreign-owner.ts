import { WorkstreamState, type TaskId, type WorkstreamId } from '@10db/contracts';
import {
  activeClaims,
  getProject,
  getTask,
  listWorkstreamPlaces,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import { findClaimed } from '../watcher';

/** Another task that works in the same folder and may yet commit or revert files the run's gate read. */
export interface ForeignOwner {
  readonly taskId: TaskId;
  readonly workstreamId: WorkstreamId;
  readonly title: string;
}

/**
 * The states in which a run, or the builder who took it over, can still commit or revert its files. A queued,
 * held or verifying run cannot: one of them waiting on the run that waits on it would hold both forever.
 */
const CAN_SETTLE: readonly WorkstreamState[] = [
  WorkstreamState.Starting,
  WorkstreamState.Running,
  WorkstreamState.HandingOff,
  WorkstreamState.WaitingHuman,
  WorkstreamState.PausedLimit,
  WorkstreamState.Recovering,
  WorkstreamState.TakenOver,
];

/**
 * The task a shared folder's gate failure waits on: another run in the project's own folder that can still
 * write and whose active claims cover a `foreign` path. Null when there is none, so nothing is known to settle
 * the files (unclaimed dirt, the task's start dirt, a run that has stopped writing) and the failure counts as
 * the run's.
 */
export function foreignOwner(
  db: DbReader,
  row: Pick<WorkstreamRow, 'projectId' | 'taskId'>,
  foreign: readonly string[],
): ForeignOwner | null {
  const project = getProject(db, row.projectId);
  // A run in a batch's worktree edits other files: only those in the project's own folder count.
  const owner = listWorkstreamPlaces(db, { projectId: row.projectId, states: CAN_SETTLE }).find(
    (w) =>
      w.taskId !== row.taskId &&
      w.worktreePath === null &&
      findClaimed(
        foreign,
        { areas: project.areas, hazards: project.hazards },
        activeClaims(db, w.id).map((c) => ({ kind: c.kind, name: c.name })),
      ).length > 0,
  );
  if (owner === undefined) return null;
  return {
    taskId: owner.taskId,
    workstreamId: owner.id,
    title: getTask(db, owner.taskId).title,
  };
}
