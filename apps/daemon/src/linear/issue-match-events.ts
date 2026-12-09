import {
  EventType,
  TaskId,
  TaskStatus,
  type LinearLinkResult,
  type ProjectId,
  type TaskDto,
} from '@10db/contracts';
import { getTask, isSetupTask, linkedIssueKeys, type DbReader } from '@10db/db';
import type { EventBus, StateStore } from '../events';
import type { Logger } from '../log';
import { reporterBlockedBy } from './reporter-events';
import { linearLinkOf } from './task-link';

/**
 * The project works from Linear: it reports there, and at least one of its tasks is linked to an issue. A project
 * that never linked one is not matched, so a project without Linear runs no match session.
 */
export function worksFromLinear(db: DbReader, projectId: ProjectId): boolean {
  return reporterBlockedBy(db, projectId) === null && linkedIssueKeys(db, projectId, 1).length > 0;
}

/** A live task of such a project with no issue of its own or of the task it follows up: the builder can link it. */
export function linkableTask(db: DbReader, task: TaskDto): boolean {
  if (task.status === TaskStatus.Done || task.status === TaskStatus.Cancelled) return false;
  if (task.external != null) return false;
  return linearLinkOf(db, task.id) === null && worksFromLinear(db, task.projectId);
}

/**
 * Finds the Linear issue of each task made with no link, in a project that works from Linear: the reporter's
 * match run reads the team's open issues and links the one the task is for, when it is sure. A follow-up or a
 * split that reports to its source's issue is left as it is.
 */
export function subscribeIssueMatches(
  bus: EventBus,
  deps: {
    state: StateStore;
    reporter: { match(taskId: TaskId, named: string | null): Promise<LinearLinkResult> };
    log: Logger;
  },
): () => void {
  const { state, reporter, log } = deps;
  return bus.subscribe((event) => {
    if (event.type !== EventType.TaskCreated) return;
    const id = TaskId.safeParse(event.entityId);
    if (!id.success) return;
    try {
      // A setup task (a pass copy's, or an onboarding repair's) is 10db's own errand, never the builder's issue.
      if (isSetupTask(state.db, id.data)) return;
      if (!linkableTask(state.db, getTask(state.db, id.data))) return;
    } catch (error) {
      log.warn(
        { err: error, taskId: id.data },
        'a new task could not be checked for a Linear issue',
      );
      return;
    }
    reporter.match(id.data, null).then(
      (result) => {
        log.info(
          result.kind === 'linked'
            ? { taskId: id.data, issue: result.link.id }
            : { taskId: id.data, reason: result.reason },
          result.kind === 'linked'
            ? 'a new task was linked to its Linear issue'
            : 'a new task was left without a Linear issue',
        );
      },
      (error: unknown) => {
        log.warn({ err: error, taskId: id.data }, 'the Linear issue match failed');
      },
    );
  });
}
