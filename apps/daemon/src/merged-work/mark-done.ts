/**
 * Marks a task Done by a merged pull request 10db did not open, and ends what was still working on
 * it. The sweep, the builder and an agent they ask all come through here.
 */
import {
  isTerminal,
  TaskStatus,
  WorkstreamState,
  type BatchId,
  type TaskDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getTask,
  latestWorkstreamOf,
  markTaskDoneByPullRequest,
  readAppSetting,
  setAppSetting,
  type DbReader,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import { postNotice, type InboxService } from '../inbox';

const appliedKey = (taskId: TaskId): string => `done-by-pr.${taskId}`;
const Applied = z.array(z.string());

/** The pull requests that have already marked the task, so the sweep leaves a Reopen standing. */
export function appliedPullRequests(db: DbReader, taskId: TaskId): readonly string[] {
  return readAppSetting(db, appliedKey(taskId), Applied, []);
}

export interface MarkDoneDeps {
  readonly state: StateStore;
  readonly inbox: Pick<InboxService, 'cancelForWorkstream'>;
  /** Stops a run that has not ended, recording why. */
  readonly cancelRun: (id: WorkstreamId, reason: string) => Promise<void>;
  readonly checkBatch: (id: BatchId) => void;
}

/** Refuses a task that is not open, as the store does; the same pull request twice changes nothing. */
export type MarkDone = (taskId: TaskId, prUrl: string) => Promise<TaskDto>;

export function createMarkDone(deps: MarkDoneDeps): MarkDone {
  return async (taskId, prUrl) => {
    const run = latestWorkstreamOf(deps.state.db, taskId);
    const going = run !== undefined && !isTerminal(run.state);
    // The mark comes first, so a refused one stops nothing.
    const task = deps.state.write((ctx) => {
      const before = getTask(ctx.tx, taskId);
      const done = markTaskDoneByPullRequest(ctx, taskId, prUrl);
      if (before.status === TaskStatus.Done) return done;
      setAppSetting(ctx, appliedKey(taskId), [...appliedPullRequests(ctx.tx, taskId), prUrl]);
      postNotice(ctx, {
        projectId: done.projectId,
        taskId,
        key: `done-by-pr:${taskId}:${prUrl}`,
        tone: 'info',
        line: `"${done.title}" is done: ${prUrl} did it`,
        body: going
          ? `The merged pull request ${prUrl} did this task, so 10db marked it done and stopped its run.`
          : `The merged pull request ${prUrl} did this task, so 10db marked it done.`,
      });
      return done;
    });
    if (run === undefined) return task;
    if (going) await deps.cancelRun(run.id, `its work already merged in ${prUrl}`);
    // A failed run has nothing to stop, and its card asks about work that is done.
    else if (run.state === WorkstreamState.Failed) deps.inbox.cancelForWorkstream(run.id);
    if (run.batchId !== null) deps.checkBatch(run.batchId);
    return task;
  };
}
