import {
  ExternalKind,
  TaskStatus,
  type ExternalLink,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { followUpSourceTask, getTask, skipFollowUpSourceTask, type DbReader } from '@10db/db';

/** The Linear issue a task reports to, and the task it reports for when that is another task's issue. */
export interface LinearTaskLink {
  readonly link: ExternalLink;
  /** The task that holds the link, when it is not this one: the nearest of its follow-up chain that has one. */
  readonly followUpOf: TaskDto | null;
  /** The chain's earlier tasks, nearest first and ending with `followUpOf`; empty for a task that holds the link. */
  readonly chain: readonly TaskId[];
}

/**
 * A task's Linear issue: its own link, or, for a follow-up (the Run these now task, one filed at a retry limit, or
 * one sent back from an acceptance or Look card) or a follow-up of one, the link of the nearest task of the chain
 * that holds one, since one issue has one live linked task and the follow-up's outcome is that issue's. A
 * cancelled source no longer holds its issue, so its follow-ups report nowhere. Null for a task with none.
 */
export function linearLinkOf(db: DbReader, taskId: TaskId): LinearTaskLink | null {
  const task = getTask(db, taskId);
  if (task.external?.kind === ExternalKind.Linear)
    return { link: task.external, followUpOf: null, chain: [] };
  if (task.external !== undefined && task.external !== null) return null;
  const seen = new Set<TaskId>([taskId]);
  const chain: TaskId[] = [];
  let sourceId = parentOf(db, taskId);
  while (sourceId !== null && !seen.has(sourceId)) {
    seen.add(sourceId);
    chain.push(sourceId);
    const source = getTask(db, sourceId);
    if (source.status === TaskStatus.Cancelled) return null;
    // Linear is the only tracker a task links today.
    if (source.external !== undefined && source.external !== null)
      return { link: source.external, followUpOf: source, chain };
    sourceId = parentOf(db, sourceId);
  }
  return null;
}

/** The task `taskId` follows: the one its skipped calls were run for, or the one it was filed to finish. */
function parentOf(db: DbReader, taskId: TaskId): TaskId | null {
  return skipFollowUpSourceTask(db, taskId) ?? followUpSourceTask(db, taskId);
}
