import {
  ExternalKind,
  TaskStatus,
  type ExternalLink,
  type ProjectId,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import {
  followUpSourceTask,
  getTask,
  projectFollowUpSources,
  skipFollowUpSourceTask,
  type DbReader,
} from '@10db/db';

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

/**
 * The tasks among `tasks`, one project's list, that `linearLinkOf` gives no issue, found for all of them from one
 * reading of the project's follow-up sources: a list of two hundred tasks asked one at a time runs thousands of
 * queries and holds the daemon for over a second. A chain that leaves the list (a cancelled source, a task the list
 * hides) is asked of `linearLinkOf` itself.
 */
export function tasksWithoutLinearLink(
  db: DbReader,
  projectId: ProjectId,
  tasks: readonly TaskDto[],
): Set<TaskId> {
  const listed = new Map(tasks.map((task) => [task.id, task]));
  const sources = projectFollowUpSources(db, projectId);
  const without = new Set<TaskId>();
  for (const task of tasks) {
    // Linear is the only tracker a task links today.
    if (task.external !== undefined && task.external !== null) continue;
    const seen = new Set<TaskId>([task.id]);
    let linked = false;
    let sourceId = sources.get(task.id);
    while (sourceId !== undefined && !seen.has(sourceId)) {
      seen.add(sourceId);
      const source = listed.get(sourceId);
      if (source === undefined) {
        linked = linearLinkOf(db, task.id) !== null;
        break;
      }
      if (source.external !== undefined && source.external !== null) {
        linked = true;
        break;
      }
      sourceId = sources.get(sourceId);
    }
    if (!linked) without.add(task.id);
  }
  return without;
}
