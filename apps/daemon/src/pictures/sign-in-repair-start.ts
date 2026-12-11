import {
  CardDecider,
  ConflictError,
  DecisionRule,
  isTerminal,
  TaskStatus,
  type AppPreviewHealthDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { getTask, latestWorkstreamOf, listProjects, removeTaskFromBoard } from '@10db/db';
import type { StateStore } from '../events';
import { CardTier, raisePictureSignInCard, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { statedSignInFailure } from './sign-in-output';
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
  /** The project's App Preview health line, whose sentence the card says. */
  readonly appPreviewHealth: (projectId: ProjectId) => AppPreviewHealthDto;
  /** Starts the task as 10db's own start (counting against the daily ceiling); throws when refused. */
  readonly begin: (taskId: TaskId) => void;
  /** Ends the task's run, if it has one that is not over. */
  readonly endRun: (taskId: TaskId) => Promise<void>;
}): SignInRepairStarter {
  const db = deps.state.db;
  const cardDeps = { state: deps.state, inbox: deps.inbox };

  /** Puts the failed sign-in's own card back, saying why the repair did not start when `refused` is given. */
  function restoreCard(projectId: ProjectId, refused?: string): void {
    const record = signInRecordOf(db, projectId);
    if (record === null) return;
    raisePictureSignInCard(cardDeps, {
      projectId,
      problem: statedSignInFailure(deps.appPreviewHealth(projectId), record.problem),
      exitCode: record.exitCode,
      output: record.tail,
      fingerprint: record.fingerprint,
      ...(refused === undefined ? {} : { refused }),
    });
  }

  /** The notice that says a repair was started cannot be taken back once it did not start. */
  function noteRefused(projectId: ProjectId, taskId: TaskId, reason: string): void {
    deps.inbox.notice({
      tier: CardTier.Notice,
      projectId,
      taskId: null,
      key: `sign-in-repair-refused:${taskId}`,
      tone: 'warning',
      line: "10db could not start the task it made to repair a project's sign-in",
      body: `The task was taken off the board, so there is nothing to undo: ${reason}`,
      decision: {
        by: CardDecider.Rule,
        rule: DecisionRule.SignInRepair,
        confidence: null,
        undo: { state: 'final', reason: 'The repair never started' },
      },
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
    // A task no longer open has nothing to start; a sign-in that works by now needs no repair.
    if (status !== TaskStatus.Open) {
      deps.state.write((ctx) => {
        clearRepairPending(ctx, projectId);
      });
      return;
    }
    if (signInRecordOf(db, projectId) === null) {
      if (workstreamId === null) drop(projectId, taskId);
      return;
    }
    try {
      deps.begin(taskId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      deps.logger.warn({ taskId, err: reason }, 'could not start the sign-in repair task');
      drop(projectId, taskId);
      restoreCard(projectId, reason);
      noteRefused(projectId, taskId, reason);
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
        // One project's pending repair that cannot be settled leaves the others to start.
        try {
          const pending = signInRepairLedgerOf(db, project.id)?.pending;
          if (pending == null) continue;
          if (latestWorkstreamOf(db, pending.taskId) !== undefined) {
            deps.state.write((ctx) => {
              clearRepairPending(ctx, project.id);
            });
            continue;
          }
          deps.logger.info(
            { projectId: project.id, taskId: pending.taskId },
            'starting a pending sign-in repair',
          );
          start(pending.taskId);
        } catch (error) {
          deps.logger.warn(
            { projectId: project.id, err: error instanceof Error ? error.message : String(error) },
            'could not settle a pending sign-in repair',
          );
        }
      }
    },
    async cancel(projectId, taskId) {
      if (getTask(db, taskId).projectId !== projectId)
        throw new ConflictError('This repair is not a task of that project');
      const task = getTask(db, taskId);
      const run = latestWorkstreamOf(db, taskId);
      // Undo is offered on the notice for good; a repair that is over has nothing left to take back.
      if (task.status !== TaskStatus.Open || (run !== undefined && isTerminal(run.state)))
        throw new ConflictError('This repair has already ended, so there is nothing to cancel');
      await deps.endRun(taskId);
      drop(projectId, taskId);
      restoreCard(projectId);
    },
  };
}
