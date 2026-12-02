import { ACTIVE_STATES, type TaskId, type WorkstreamId } from '@10db/contracts';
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
 * The task a shared folder's gate failure waits on: among the project's other live runs in the folder,
 * the one whose claims cover a `foreign` path, else any one of them. Null when none is live, so nothing
 * will settle the files and the failure counts as the run's.
 */
export function foreignOwner(
  db: DbReader,
  row: WorkstreamRow,
  foreign: readonly string[],
): ForeignOwner | null {
  const project = getProject(db, row.projectId);
  // A run in a batch's worktree edits other files: only those in the project's own folder count.
  const others = listWorkstreamPlaces(db, {
    projectId: row.projectId,
    states: ACTIVE_STATES,
  }).filter((w) => w.taskId !== row.taskId && w.worktreePath === null);
  const covering = others.find(
    (w) =>
      findClaimed(
        foreign,
        { areas: project.areas, hazards: project.hazards },
        activeClaims(db, w.id).map((c) => ({ kind: c.kind, name: c.name })),
      ).length > 0,
  );
  const owner = covering ?? others[0];
  if (owner === undefined) return null;
  return {
    taskId: owner.taskId,
    workstreamId: owner.id,
    title: getTask(db, owner.taskId).title,
  };
}
