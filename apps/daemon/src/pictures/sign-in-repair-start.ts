import { ConflictError, TaskStatus, type ProjectId, type TaskId } from '@10db/contracts';
import { getTask, latestWorkstreamOf, listProjects, removeTaskFromBoard } from '@10db/db';
import type { StateStore } from '../events';
import { raisePictureSignInCard, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { clearRepairPending, signInRepairLedgerOf } from './sign-in-repair-ledger';
import { signInRecordOf } from './sign-in-record';

// The task 10db starts to repair a failed picture sign-in is inserted in the check's write and started after
// it commits, so a daemon that stops between the two leaves it pending in the ledger. Both starts, the one
// right after the commit and the start-up sweep, go through here, and so does a start that is refused.

export interface SignInRepairStarter {
  /** Starts the pending repair task; a refused start puts its reason on the project's card. */
  start(taskId: TaskId): void;
  /** Starts every repair the ledger holds pending that has no run, as the daemon starts. */
  sweep(): void;
  /** Takes the repair back: ends its run, removes its task, and puts the failed sign-in's card back. */
  cancel(projectId: ProjectId, taskId: TaskId): Promise<void>;
}

export function createSignInRepairStarter(deps: {
  readonly state: StateStore;
  readonly inbox: InboxService;
  readonly logger: Logger;
  /** Starts the task as 10db's own start (counting against the daily ceiling); throws when refused. */
  readonly begin: (taskId: TaskId) => void;
  /** Ends the task's run, if it has one that is not over. */
  readonly endRun: (taskId: TaskId) => Promise<void>;
}): SignInRepairStarter {
  const db = deps.state.db;
  const cardDeps = { state: deps.state, inbox: deps.inbox };

  /** Puts the failed sign-in's own card back, with `extra` in its words. */
  function restoreCard(projectId: ProjectId, extra: string | null): void {
    const record = signInRecordOf(db, projectId);
    if (record === null) return;
    raisePictureSignInCard(cardDeps, {
      projectId,
      problem: extra === null ? record.problem : `${record.problem}\n${extra}`,
      exitCode: record.exitCode,
      output: record.tail,
    });
  }

  /** Takes an unstarted repair task off the board and clears its pending mark. */
  function drop(projectId: ProjectId, taskId: TaskId): void {
    deps.state.write((ctx) => {
      if (getTask(ctx.tx, taskId).status === TaskStatus.Open) removeTaskFromBoard(ctx, taskId);
      clearRepairPending(ctx, projectId);
    });
  }

  function start(taskId: TaskId): void {
    const { projectId, status, workstreamId } = getTask(db, taskId);
    // A sign-in that works by now needs no repair.
    if (status !== TaskStatus.Open || signInRecordOf(db, projectId) === null) {
      if (workstreamId === null) drop(projectId, taskId);
      return;
    }
    try {
      deps.begin(taskId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      deps.logger.warn({ taskId, err: reason }, 'could not start the sign-in repair task');
      drop(projectId, taskId);
      restoreCard(projectId, `10db tried to repair it and could not start the task: ${reason}`);
      return;
    }
    deps.state.write((ctx) => {
      clearRepairPending(ctx, projectId);
    });
  }

  return {
    start,
    sweep() {
      for (const project of listProjects(db)) {
        const pending = signInRepairLedgerOf(db, project.id)?.pending;
        if (pending == null) continue;
        if (latestWorkstreamOf(db, pending.taskId) !== undefined) {
          deps.state.write((ctx) => {
            clearRepairPending(ctx, project.id);
          });
          continue;
        }
        start(pending.taskId);
      }
    },
    async cancel(projectId, taskId) {
      if (getTask(db, taskId).projectId !== projectId)
        throw new ConflictError('This repair is not a task of that project');
      await deps.endRun(taskId);
      drop(projectId, taskId);
      restoreCard(projectId, null);
    },
  };
}
