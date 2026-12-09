import {
  BatchState,
  ConflictError,
  StepRole,
  TaskStatus,
  WorkstreamState,
  isTerminal,
  mintId,
  type BatchId,
  type OnboardingFailure,
  type Provider,
  type ProjectFileActions,
  type ProjectId,
  type QueueWait,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  clearWorktreePath,
  deleteCuttingBatch,
  getAccountRow,
  getBatch,
  getProject,
  insertBatch,
  insertOnboardingTask,
  latestWorkstreamOf,
  setTaskStatus,
  transitionBatch,
  type DbReader,
} from '@10db/db';
import type { Clock } from '../clock';
import { chargeSetupClock, sessionSteps, SETUP_CLOCK_START, type SetupClock } from '../copy-setup';
import type { AccountRuntime } from '../accounts';
import { madeWorktreeRoot, worktreePathFor } from '../delivery';
import { projectAgentOf } from '../environment';
import type { StateStore } from '../events';
import { WORKTREE_LOCK_PREFIX, type Git } from '../git';
import type { Logger } from '../log';
import type { Runner } from '../runner';
import { insertPlannedWorkstream, planForStart } from '../team';
import { abandonedLaneRef, makeDraftCommit } from './branch';
import { noRepairArea, REPAIR_BRANCH, REPAIR_BUDGET_MS, repairTask } from './brief';

// The setup session of a failed proof: a hidden lane on the project's account, in a worktree of its own on the
// onboarding branch. It implements only (no gate, no ship, no base merge) and reaches no Docker; the one way it
// proves a fix is `prove_app`, which the onboarding run answers.

export interface Repair {
  /** Why the project's account can't run a setup session now; null when it can. */
  blocked(projectId: ProjectId): string | null;
  begin(
    projectId: ProjectId,
    input: {
      readonly failure: OnboardingFailure;
      readonly sha: string;
      readonly draft: ProjectFileActions;
    },
  ): TaskId;
  steps(taskId: TaskId): readonly string[];
  wait(taskId: TaskId): string | null;
  end(taskId: TaskId): Promise<void>;
  /**
   * Waits until the session is over on its own: its lane ended, its time ran out, or `signal` aborted. The time
   * is the session's own: not a wait in the queue, a hold, a park out of usage, a question to the builder, or a
   * proof that `proving` says is running.
   */
  over(taskId: TaskId, signal: AbortSignal, proving?: () => boolean): Promise<RepairOver>;
}

/** How a session ended without a tool's word. */
export type RepairOver =
  | { readonly kind: 'ended' }
  | { readonly kind: 'spent' }
  | { readonly kind: 'stopped' }
  | { readonly kind: 'refused'; readonly words: string };

export interface RepairDeps {
  readonly state: StateStore;
  readonly git: Pick<
    Git,
    | 'addWorktree'
    | 'removeWorktree'
    | 'branchTip'
    | 'keepRef'
    | 'isAncestor'
    | 'deleteBranchIfAt'
    | 'fileAt'
    | 'fileCommit'
  >;
  readonly runner: Pick<Runner, 'cancel'>;
  readonly accounts: Pick<AccountRuntime, 'pauseOf'>;
  /** What a queued run waits for, as the scheduler last found it. */
  readonly waitOf: (id: WorkstreamId) => QueueWait | undefined;
  /** Asks the scheduler to look at its queue. */
  readonly onWorkQueued: () => void;
  /** Whether the harness's tool is installed and ready (a Codex copy is fetched); absent, every one is. */
  readonly toolReady?: (harness: Provider) => boolean;
  /** Where 10db's worktrees live. */
  readonly worktreeRoot: string;
  readonly clock: Clock;
  readonly logger: Pick<Logger, 'warn' | 'info'>;
  /** Whether the lane waits at a hold on new sessions: it has begun nothing, so the time is not charged. */
  readonly waitsAtHold?: (id: WorkstreamId) => boolean;
  /** Waits `ms` unless `signal` aborts first; a timer by default. */
  readonly pause?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timing?: Partial<{ readonly budgetMs: number; readonly watchEveryMs: number }>;
}

/** A lane state that has stopped working on its own: finished, waiting on a person, failed or stopped. */
const LANE_OVER: readonly WorkstreamState[] = [
  WorkstreamState.Verifying,
  WorkstreamState.Done,
  WorkstreamState.Held,
  WorkstreamState.Failed,
  WorkstreamState.Cancelled,
];

const realPause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    // A real timer on purpose: it paces a real lane.
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

const wordsOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function createRepair(deps: RepairDeps): Repair {
  const db: DbReader = deps.state.db;
  const pause = deps.pause ?? realPause;
  const budgetMs = deps.timing?.budgetMs ?? REPAIR_BUDGET_MS;
  const watchEveryMs = deps.timing?.watchEveryMs ?? 2_000;
  /** Each session's worktree cut, which its lane starts after. */
  const cuts = new Map<TaskId, Promise<string>>();

  /** Makes the draft's commit, the worktree on the onboarding branch at it, the batch and the lane. */
  async function cut(
    taskId: TaskId,
    projectId: ProjectId,
    input: { readonly sha: string; readonly draft: ProjectFileActions },
  ): Promise<string> {
    const project = getProject(db, projectId);
    const repo = project.repoPath;
    const made = await makeDraftCommit(deps.git, repo, input.sha, input.draft);
    // A branch an earlier session left is kept when it is where this one starts, else put aside whole.
    const existing = await deps.git.branchTip(repo, REPAIR_BRANCH);
    let startPoint: string | null = made.tip;
    if (existing !== null) {
      // The edits of an earlier session on this base go on; one from another base is put aside whole.
      if (await deps.git.isAncestor(repo, input.sha, existing)) startPoint = null;
      else {
        await deps.git.keepRef(repo, abandonedLaneRef(projectId, existing), existing);
        await deps.git.deleteBranchIfAt(repo, REPAIR_BRANCH, existing);
      }
    }
    const root = madeWorktreeRoot(deps.worktreeRoot);
    const path = worktreePathFor(root, project, REPAIR_BRANCH);
    // An earlier session's worktree at the path is gone before this one's is made.
    await deps.git.removeWorktree(repo, path).catch(() => undefined);
    const batchId = mintId('Batch');
    deps.state.write((w) => {
      insertBatch(w, {
        id: batchId,
        projectId,
        title: `10db works out ${project.name}'s app`,
        baseBranch: project.baseBranch,
        autoMerge: false,
        worktreePath: path,
      });
    });
    let head: string;
    try {
      head = await deps.git.addWorktree({
        repo,
        path,
        branch: REPAIR_BRANCH,
        startPoint: startPoint ?? null,
        lockReason: `${WORKTREE_LOCK_PREFIX}${batchId}`,
      });
    } catch (error) {
      deps.state.write((w) => {
        deleteCuttingBatch(w, batchId, 'the setup session could not be cut');
      });
      throw error;
    }
    deps.state.write((w) => {
      transitionBatch(w, batchId, {
        to: BatchState.Open,
        patch: { branch: REPAIR_BRANCH, baseSha: input.sha },
      });
      const plan = planForStart(w.tx, taskId);
      // One implement step: no reviewer or plan session runs beside it.
      const steps = plan.steps.filter((step) => step.role === StepRole.Implement);
      insertPlannedWorkstream(
        w,
        taskId,
        { ...plan, steps: steps.length > 0 ? steps : plan.steps.slice(0, 1) },
        batchId,
      );
    });
    deps.logger.info({ taskId, head }, 'repair session cut');
    deps.onWorkQueued();
    return path;
  }

  return {
    blocked(projectId) {
      const project = getProject(db, projectId);
      const none = noRepairArea(project);
      if (none !== null) return none;
      const account = getAccountRow(db, project.accountId);
      let harness: Provider;
      try {
        harness = projectAgentOf(project, account).harness;
      } catch (error) {
        return `10db can't run a setup session on ${account.label} yet (${wordsOf(error)})`;
      }
      if (deps.toolReady?.(harness) === false)
        return `The ${harness} tool isn't installed and ready on this Mac yet, so no setup session can run on ${account.label}`;
      const paused = deps.accounts.pauseOf(account.id);
      if (paused !== null)
        return `${account.label} is paused (${paused.reason.replaceAll('_', ' ')}), so no setup session can run now`;
      return null;
    },
    begin(projectId, input) {
      const project = getProject(db, projectId);
      const task = repairTask({ project, failure: input.failure, draft: input.draft });
      if (task === null)
        throw new ConflictError(noRepairArea(project) ?? 'No setup session can run.');
      const taskId = deps.state.write((w) => insertOnboardingTask(w, task, projectId).id);
      const cutting = cut(taskId, projectId, input);
      // Read by `over`; a refusal waits there for a caller.
      cutting.catch(() => undefined);
      cuts.set(taskId, cutting);
      return taskId;
    },
    steps(taskId) {
      return sessionSteps(db, taskId);
    },
    wait(taskId) {
      const run = latestWorkstreamOf(db, taskId);
      if (run === undefined || isTerminal(run.state)) return null;
      const waits = deps.waitOf(run.id)?.line;
      if (waits !== undefined) return waits;
      if (run.state === WorkstreamState.PausedLimit)
        return "The setup session is paused: the account's usage limit is reached. It goes on when the limit resets.";
      if (run.state === WorkstreamState.WaitingHuman)
        return 'The setup session is waiting for you: its question or permission is in the Inbox.';
      return null;
    },
    async over(taskId, signal, proving) {
      try {
        await cuts.get(taskId);
      } catch (error) {
        return { kind: 'refused', words: wordsOf(error) };
      }
      let used: SetupClock = SETUP_CLOCK_START;
      for (;;) {
        await pause(watchEveryMs, signal);
        if (signal.aborted) return { kind: 'stopped' };
        const ws = latestWorkstreamOf(db, taskId);
        const running =
          ws !== undefined &&
          (ws.state === WorkstreamState.Starting || ws.state === WorkstreamState.Running) &&
          deps.waitsAtHold?.(ws.id) !== true &&
          proving?.() !== true;
        used = chargeSetupClock(used, deps.clock.now().getTime(), running);
        if (used.usedMs > budgetMs) return { kind: 'spent' };
        if (ws !== undefined && LANE_OVER.includes(ws.state)) return { kind: 'ended' };
      }
    },
    async end(taskId) {
      const ws = latestWorkstreamOf(db, taskId);
      // A cut under way finishes first, so what it made is what is taken away.
      await cuts.get(taskId)?.catch(() => undefined);
      if (ws !== undefined)
        await deps.runner.cancel(ws.id).catch((error: unknown) => {
          deps.logger.warn({ taskId, err: wordsOf(error) }, 'a setup lane was not stopped');
        });
      const latest = latestWorkstreamOf(db, taskId) ?? ws;
      const batchId: BatchId | null = latest?.batchId ?? null;
      deps.state.write((w) => {
        setTaskStatus(w, taskId, TaskStatus.Cancelled);
      });
      cuts.delete(taskId);
      if (batchId === null) return;
      const batch = getBatch(db, batchId);
      if (batch.worktreePath !== null) {
        const project = getProject(db, batch.projectId);
        // Only the worktree goes: the branch keeps the session's commits for the next try or Commit.
        await deps.git
          .removeWorktree(project.repoPath, batch.worktreePath)
          .catch((error: unknown) => {
            deps.logger.warn({ taskId, err: wordsOf(error) }, 'a setup worktree was not removed');
          });
      }
      deps.state.write((w) => {
        const current = getBatch(w.tx, batchId);
        if (current.worktreePath !== null) clearWorktreePath(w, batchId);
        if (current.state === BatchState.Open)
          transitionBatch(w, batchId, {
            to: BatchState.Abandoned,
            reason: 'the setup session ended',
          });
      });
    },
  };
}
