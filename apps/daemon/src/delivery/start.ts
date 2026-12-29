import { reserveGitNaming } from './folder-wait';
import {
  ACTIVE_STATES,
  BatchStartInput,
  BatchState,
  ConflictError,
  COPY_NEEDS_REVIEW,
  CopyStep,
  DEPS_HAZARD,
  Delivery,
  InvalidError,
  isTerminal,
  mintId,
  TaskStatus,
  StepRole,
  UNFINISHED_BATCH_STATES,
  WorkspaceMode,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type LandingGroupId,
  type ProjectDto,
  type ProjectId,
  type StepPlanDto,
  type TaskDto,
  type TaskId,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  deleteCuttingBatch,
  findUnfinishedBatch,
  getBatch,
  getBoardColumn,
  getProject,
  getTask,
  getWorkstream,
  getWorkstreamRow,
  insertBatch,
  getLocalCopy,
  insertLocalCopy,
  isLivePromoting,
  queuedCopiesOf,
  pendingSkipFollowUps,
  queuedCopyBatchIds,
  unfinishedCopiesOf,
  listWorkstreams,
  listWorkstreamPlaces,
  patchBatch,
  patchLocalCopy,
  passHoldingTask,
  patchTask,
  placeTaskByRule,
  clearBatchNotice,
  setBatchNotice,
  transitionBatch,
  transitionWorkstream,
  holdForMerge,
  isMergeWaiting,
  mergeWaitBatchIds,
  releaseMergeWait,
  type WriteContext,
} from '@10db/db';
import { findBatch } from './shared-ci-fix';
import { githubRepoOf, PrState } from '../github';
import {
  insertJoinedWorkstream,
  insertPlannedWorkstream,
  planForStart,
  retryWorkstream,
  type RetryOptions,
  type RunOrigin,
} from '../team';
import { batchBranchName } from './branch-name';
import { endCarriedRun, shapeCarriedRun, type CarriedRun } from './carried-run';
import { planCancelledKept } from './cancelled-kept';
import {
  forTasks as cardForTasks,
  startCards,
  type CardText,
  type StartRequest,
  refusalReason,
} from './cards';
import { withdrawWaitCards } from './copy-landing-cards';
import { resetCopyJournal } from './copy-reset';
import { batchCheckout, lanesInProjectCheckout } from './checkout';
import { ghCall, networkCall, raise, raiseIn, showNotice, type DeliveryContext } from './context';
import { copySlots } from './copy-slots';
import { unfinishedDependencies, unmergedDependencies, type BlockedTask } from './deps';
import { goalJoin, startPairs, type OpenGoalBatch } from './goal-batches';
import { goalShipping, openCopyBatches } from './goal-shipping';
import { groupByDependency } from './grouping';
import { jobKey, JobQueue } from './jobs';
import { landingHold, planLandings, shippedLandingNotice } from './landing-join';
import { mergeBlockers, startsWaiting } from './merge-wait';
import { keptRevertOf, settleRetriedLeftOutCard } from './left-out-settle';
import { NOTICE_KEY } from './notices';
import { batchPlacement, placementWords, refuseCrossPlacementDependency } from './placement';
import { resolveStartCards } from './stale-cards';
import { forgetStartSiblings, recordStartSiblings, startSiblings } from './start-siblings';
import {
  joinsLanding,
  landingWarnings,
  missingLandingBranch,
  sharedLanding,
  type SameStart,
} from './landing';
import { cutWorktree, type CutTasks, type Plans } from './worktree-cut';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';
import { reopenWhenWhole, reopenWorktreeBatch } from './worktree-repair';

/**
 * `selfStarted` marks a start 10db made by itself, so its runs count toward, and are held at, the
 * project's daily ceiling; `pulled` one of those that Auto-start's lane pull made. A start the builder
 * or their agent asked for passes neither.
 *
 * `refusalAnswered` is set by a caller that gets a refusal of the start itself in its own answer (the
 * HTTP route, the builder's tool), so a start refused for unfinished dependencies raises no card for
 * it. A start nobody waits on has no answer to carry the refusal, so the card is how it is told.
 */
export interface StartOptions extends RunOrigin {
  readonly refusalAnswered?: boolean;
  /** A held run's place to go on from in the new batch: its steps, step and next action, not a fresh plan. */
  readonly carry?: CarriedRun;
  /**
   * The start of one task may wait for unfinished dependencies instead of being refused: its copy
   * waits in the queue, or its pull request's batch is held uncut, until their work is there.
   */
  readonly afterDependencies?: boolean;
}

export interface BatchStarter {
  /**
   * Starts the tasks by each one's placement: the tasks in Your folder join the project's OPEN shared
   * batch (or, as fix tasks, its FAILED one), or else make it; the tasks in separate copies share a
   * new batch, apart from those that ship alone or land elsewhere (`startPairs`). A `batchId` adds
   * every task to that batch instead, in its placement. Answers at once with the batches made or joined; git and gh checks finish in the
   * background, and their refusals are cards (batch delivery spec §5, task placement spec §5).
   */
  startBatch(projectId: ProjectId, input: BatchStartInput, opts?: StartOptions): BatchDto[];
  /** The builder's `startBatch` of a task that left the batch `apart`, which no join may offer it. */
  startApart(projectId: ProjectId, input: BatchStartInput, apart: BatchId): BatchDto[];
  /**
   * One task in a local project that works in a separate copy: a new batch of its own, cut at once, or,
   * while the project's copies take all of its lane cap (`copySlots`), held until `advanceCopyQueue`
   * cuts it; a dependent of a task that is held joins its batch. Otherwise one
   * task in a pull-request project: in Your folder, a member of the open shared batch or a new
   * one titled after it; in a separate copy, always a new batch of its own.
   */
  startTask(taskId: TaskId, opts?: StartOptions): BatchDto;
  /**
   * Cuts each local project's waiting copies, oldest first, while its copies leave room under its lane
   * cap, and past the cap one that a copy at work waits on (`copySlots`); drops a waiting copy none of
   * whose tasks is left. Called whenever a batch or a run changes and after startup recovery; a copy
   * whose settings no longer admit it is refused with a card, as at a start, and the next one goes on.
   */
  advanceCopyQueue(): void;
  /**
   * Cuts each held batch whose prerequisites' work is on the base now, so its branch holds that work,
   * and removes one none of whose tasks is left. Called on every batch, run and task change and after
   * startup recovery (`subscribeMergeWaits`).
   */
  advanceMergeWaits(): void;
  /**
   * Refuses while a join of the task is pending, from its start until the join writes or refuses: its
   * placement is the one the join will use (task placement spec §5). The store checks the rest.
   */
  refuseIfJoining(taskId: TaskId): void;
  /** What `refuseIfJoining` would refuse with, for a caller that reports refusals together. */
  joiningProblem(taskId: TaskId): string | null;
  /**
   * Throws what `startTask` would refuse, as if the batch `ending` (when given) had already ended, and
   * writes nothing (a refusal's card is raised as the start's own would be). Starting over checks this
   * before it abandons the failed attempt's batch, so a refused start leaves that batch as it was. A
   * held run's answer checks it before it commits with `carrying` the run the start carries on, so a
   * refused carry leaves the run held on its card. `opts.refusalAnswered` leaves the card to the caller's
   * answer, as it does for `startTask`.
   */
  refuseStart(
    taskId: TaskId,
    ending: BatchId | undefined,
    carrying?: WorkstreamId,
    opts?: StartOptions,
  ): void;
  /**
   * Why this task cannot be a separate copy, or null: its process has no review step, its areas name the
   * `deps` hazard, it lands off the base, or the project has no gate command or has copies off. A start
   * and a queued copy's cut place such a task in Your folder with this reason instead of refusing it.
   */
  copyUnfit(project: ProjectDto, task: TaskDto): string | null;
  /**
   * Cuts a CUTTING batch again, as the start that made it would have: the daemon stopped mid-cut and
   * startup recovery has cleared what that cut left (`recoverBatches`). Its tasks keep their
   * workstreams. A refusal raises its card as a first cut's does.
   */
  recut(batchId: BatchId): void;
  /**
   * Every Retry of a failed workstream, whichever screen asked: the run goes back to the queue and
   * its batch reopens (`reopen`). Refused while a join of its task is pending, since the join writes
   * a new run for the task and one-active-workstream would then refuse the join. Refused too when the
   * task moved to a placement its batch doesn't work in, saying why: a retry stays in the batch.
   * `own` is 10db trying a stopped run again by itself (`retryWorkstream`).
   */
  retry(id: WorkstreamId, note?: string, options?: RetryOptions): WorkstreamDto;
  /**
   * After a workstream Retry: a FAILED worktree batch reopens in the cut queue once its worktree is
   * whole. Any other batch is left as it is.
   */
  reopen(batchId: BatchId): void;
}

/** What a join came to: written or refused with a card, or to be started as if it had no batch. */
const JoinOutcome = { Done: 'done', StartFresh: 'start_fresh' } as const;
type JoinOutcome = (typeof JoinOutcome)[keyof typeof JoinOutcome];

/** A goal join's batch can no longer take the task; the task starts fresh instead of being refused. */
class GoalJoinStaleError extends Error {
  override readonly name = 'GoalJoinStaleError';
}

/**
 * A start refused for tasks it depends on that are not finished. It carries the card the refusal
 * would raise: whoever has no answer to give the builder raises it (`raisingRefusal`).
 */
class UnfinishedDependenciesError extends ConflictError {
  readonly projectId: ProjectId;
  readonly card: ReturnType<typeof cardForTasks>;

  constructor(projectId: ProjectId, card: ReturnType<typeof cardForTasks>) {
    super(`${card.title}. ${card.body}`);
    this.projectId = projectId;
    this.card = card;
  }
}

export function createBatchStarter(ctx: DeliveryContext): BatchStarter {
  const db = ctx.state.db;
  /**
   * The tasks of every join not yet written or refused. A join can't insert its workstreams with the
   * request, since its batch is open and the scheduler would launch them before the join's checks
   * finish, so this closes the window instead. It ends with the process, as the join's job does.
   */
  const joining = new Set<TaskId>();
  /**
   * The tasks of a start 10db made by itself whose runs are not written yet, each with its marks. Each
   * insert takes its task's marks once; a refused start, or a join that ends without starting fresh,
   * forgets them, so a later start by the builder is never marked. It ends with the process, as a
   * pending join does; a recut keeps the runs already written, marks and all.
   */
  const ownStarts = new Map<TaskId, RunOrigin>();

  /**
   * Tasks whose carried run was dropped by a refused or failed start, or ended into a batch still being
   * cut: a start now plans them afresh unless the cut succeeds.
   */
  const lostCarry = new Set<TaskId>();

  /** A refused start's card; for a carried task it says the carried place is gone and Start plans afresh. */
  function forTasks(
    card: CardText,
    taskIds: Iterable<TaskId>,
    request?: Partial<StartRequest> | null,
  ): ReturnType<typeof cardForTasks> {
    const ids = [...taskIds];
    const lost = ids.filter((id) => carries.has(id) || lostCarry.has(id));
    for (const id of lost) lostCarry.delete(id);
    const note =
      'The run it was carrying on lost its place (its steps and attempts): starting again plans the task afresh.';
    return cardForTasks(
      lost.length === 0 ? card : { ...card, body: `${card.body}\n\n${note}` },
      ids,
      request,
    );
  }

  const own = (taskId: TaskId): RunOrigin => {
    const origin = ownStarts.get(taskId) ?? {};
    ownStarts.delete(taskId);
    return origin;
  };

  function forgetOwn(taskIds: Iterable<TaskId>): void {
    for (const id of taskIds) {
      ownStarts.delete(id);
      const carry = carries.get(id);
      carries.delete(id);
      if (carry !== undefined) lostCarry.add(id);
      // A start dropped before it wrote the carried run leaves the held run waiting on a closed card.
      carry?.onDropped();
    }
  }

  /** Runs a start with its tasks marked when 10db made it by itself; a refusal forgets the marks it set. */
  function asOwn<T>(taskIds: readonly TaskId[], opts: StartOptions | undefined, start: () => T): T {
    if (opts?.selfStarted !== true) return start();
    // A mark already held belongs to a pending join of an earlier start, which keeps it.
    const added = taskIds.filter((id) => !ownStarts.has(id));
    for (const id of added) ownStarts.set(id, { selfStarted: true, pulled: opts.pulled === true });
    try {
      return start();
    } catch (error) {
      forgetOwn(added);
      throw error;
    }
  }

  /**
   * The held run each task is being carried on from, until the run it starts in a new batch is written
   * or the start is refused (`forgetOwn`): a join writes after `startTask` has returned.
   */
  const carries = new Map<TaskId, CarriedRun>();

  /**
   * The tasks whose start may wait for their dependencies. Read only while `startTask` runs: what the
   * start writes is what keeps the wait after it.
   */
  const behind = new Set<TaskId>();

  /**
   * A planned run, or, where its task is being carried on, the run that takes the held run's place: the
   * held run ends in this write. Into a CUTTING batch, a cut that is then refused cancels the new run too,
   * so the task is marked in `lostCarry` until the cut succeeds and the refusal's card says the place is gone.
   */
  function insertRun(
    w: WriteContext,
    taskId: TaskId,
    plan: StepPlanDto,
    batchId: BatchId | null,
    startOpts: RunOrigin,
    joins = false,
  ): WorkstreamDto {
    const carry = carries.get(taskId);
    carries.delete(taskId);
    if (carry !== undefined && !endCarriedRun(w, carry))
      throw new ConflictError('The held run is not held any more: nothing to carry on');
    const carried = carry;
    if (
      carried !== undefined &&
      batchId !== null &&
      getBatch(w.tx, batchId).state === BatchState.Cutting
    )
      lostCarry.add(taskId);
    const run =
      joins && batchId !== null
        ? insertJoinedWorkstream(w, taskId, plan, batchId, startOpts)
        : insertPlannedWorkstream(w, taskId, plan, batchId, startOpts);
    if (carried === undefined) return run;
    shapeCarriedRun(w, run.id, carried);
    return getWorkstream(w.tx, run.id);
  }

  /** Queues a join, holding its tasks in `joining` until it writes or refuses. */
  function queueJoin(
    batch: BatchDto,
    tasks: readonly TaskDto[],
    plans: Plans,
    inBatch: ReadonlySet<TaskId>,
    goal: boolean,
  ): void {
    for (const task of tasks) joining.add(task.id);
    ctx.jobs.run(jobKey(batch, JobQueue.Cut), async (signal) => {
      let outcome: JoinOutcome = JoinOutcome.Done;
      try {
        outcome = await join(batch.id, tasks, plans, inBatch, signal, goal);
      } finally {
        for (const task of tasks) joining.delete(task.id);
        // A fresh start writes the runs itself and takes the marks then.
        if (outcome !== JoinOutcome.StartFresh) forgetOwn(tasks.map((t) => t.id));
        restoreKeptNotice(batch);
      }
      if (outcome === JoinOutcome.StartFresh) startFresh(batch, tasks);
    });
  }

  /**
   * Puts back the kept-work notice a start took off `planned` for its join, when the join ended with
   * the batch still open and holding only cancelled runs. A join that adds no run leaves the copy as
   * the notice describes it, and the notice is what lets the next start join the batch and the cleanup
   * sweep park it.
   */
  function restoreKeptNotice(planned: BatchDto): void {
    const notice = planned.notices.find((n) => n.key === NOTICE_KEY.cancelledKept);
    if (notice === undefined) return;
    ctx.state.write((w) => {
      const now = getBatch(w.tx, planned.id);
      // A notice written since then is the newer word on what the copy holds.
      if (now.state !== BatchState.Open || now.notices.some((n) => n.key === notice.key)) return;
      const runs = listWorkstreams(w.tx, { batchId: planned.id });
      if (runs.every((run) => run.state === WorkstreamState.Cancelled))
        setBatchNotice(w, planned.id, notice);
    });
  }

  /**
   * A goal join is best effort: when its batch can no longer take the task, the task starts as one
   * that had no batch to join, which may join another open batch of its goal or make its own.
   */
  function startFresh(left: BatchDto, tasks: readonly TaskDto[]): void {
    const projectId = left.projectId;
    try {
      // The batch just left is not offered again, or the same join would be planned forever.
      startBatchApart(
        projectId,
        { title: tasks[0]?.title ?? '', taskIds: tasks.map((t) => t.id) },
        left.id,
      );
    } catch (error) {
      forgetOwn(tasks.map((t) => t.id));
      ctx.logger.warn({ projectId, err: error }, 'a task that left a goal join did not start');
      // The start was accepted, so no answer is left to carry its refusal: a card does.
      raise(
        ctx.inbox,
        projectId,
        error instanceof UnfinishedDependenciesError
          ? error.card
          : forTasks(
              startCards.notStarted(error),
              tasks.map((t) => t.id),
              { title: tasks[0]?.title ?? '' },
            ),
      );
    }
  }

  /**
   * Runs a batch's cut as its job. The record of the batches of its start goes in the write that
   * opens or deletes the row, so a crash can't leave it; a shutdown mid-cut leaves both for `recut`.
   */
  function runCut(batch: BatchDto, run: (signal: AbortSignal) => Promise<void>): void {
    ctx.jobs.run(jobKey(batch, JobQueue.Cut), run);
  }

  const joiningText = (task: TaskDto): string =>
    `${task.title} is joining a batch; where it works and its areas can't change, and it can't start again, until it has joined or been refused`;

  function joiningRefusal(task: TaskDto): ConflictError {
    return new ConflictError(joiningText(task));
  }

  function refuseIfJoining(taskId: TaskId): void {
    if (joining.has(taskId)) throw joiningRefusal(getTask(db, taskId));
  }

  function joiningProblem(taskId: TaskId): string | null {
    return joining.has(taskId) ? joiningText(getTask(db, taskId)) : null;
  }

  /**
   * A retry stays in its batch, so it can't run where a task that moved says it will. Only a retry the
   * store would otherwise take is refused here; `retryWorkstream` answers the rest in its own words.
   */
  function refuseMovedRetry(id: WorkstreamId): void {
    const row = getWorkstreamRow(db, id);
    const task = getTask(db, row.taskId);
    if (row.state !== WorkstreamState.Failed || row.batchId === null) return;
    // A closed or parked task can't start over either, so `retryWorkstream` says why, as it checks first.
    if (task.status === TaskStatus.Cancelled || task.boardColumnId !== null) return;
    if (task.workstreamId !== id) return;
    const batch = getBatch(db, row.batchId);
    if (batch.state !== BatchState.Open && batch.state !== BatchState.Failed) return;
    if (batchPlacement(batch) === task.workspaceMode) return;
    const from = placementWords(batchPlacement(batch));
    const to = placementWords(task.workspaceMode);
    throw new ConflictError(
      landingHold(db, task, batch) ??
        `${task.title} is set to work in ${to}, but its failed run is in batch "${batch.title}" in ${from}, and a retry stays in its batch. Start over to run it in ${to}, or set it back to ${from} to retry it there.`,
    );
  }

  function reopen(batchId: BatchId): void {
    const batch = getBatch(db, batchId);
    if (batch.state === BatchState.Failed && batch.worktreePath !== null)
      reopenWorktreeBatch(ctx, batchId, 'a workstream was retried');
  }

  /** A task placed in a separate copy of a local project. */
  function isCopyTask(project: ProjectDto, task: TaskDto): boolean {
    return project.delivery === Delivery.Local && task.workspaceMode === WorkspaceMode.Worktree;
  }

  /**
   * Why a task of a local project cannot be a separate copy: copies still on, a gate, a landing on the
   * base, no work on the `deps` hazard, a review in the task's process. Settings and rigor can change
   * after the placement was admitted, so the start asks again, and so does the cut of a copy that waited.
   */
  function copyUnfit(project: ProjectDto, task: TaskDto): string | null {
    if (!project.localCopies)
      return `${project.name} does not allow separate copies; turn them on in its delivery settings`;
    if (project.gateCommand === null)
      return 'A separate copy lands only after the gate runs: set a gate command first';
    if (task.landing.kind !== 'base')
      return 'A separate copy lands on the base branch, and this task lands elsewhere';
    if (task.areas.includes(DEPS_HAZARD))
      return 'A separate copy does not take dependency changes: this task works on the deps hazard';
    const plan = planForStart(db, task.id);
    return plan.steps.some((step) => step.role === StepRole.Review) ? null : COPY_NEEDS_REVIEW;
  }

  /** What a start that must be a copy throws when the task cannot be one. */
  function refuseLocalCopy(project: ProjectDto, task: TaskDto): StepPlanDto {
    const reason = copyUnfit(project, task);
    if (reason !== null) throw new InvalidError(reason);
    return planForStart(db, task.id);
  }

  /**
   * The waiting copy that holds every unfinished dependency of the task, if there is one: the task
   * goes into it, and the copy lands both together.
   */
  function waitingCopyOfDependencies(task: TaskDto, waiting: readonly BatchDto[]): BatchDto | null {
    const blocked = unfinishedDependencies(db, [task], new Set([task.id]));
    const deps = blocked.flatMap((b) => b.deps);
    if (deps.length === 0) return null;
    return (
      waiting.find((batch) => {
        const members = new Set(listWorkstreams(db, { batchId: batch.id }).map((w) => w.taskId));
        return deps.every((dep) => members.has(dep.id));
      }) ?? null
    );
  }

  /**
   * The waiting copy a task's own copy would be part of, if any; a dependency that no such copy holds
   * and that is unfinished refuses the start.
   */
  function copyToJoin(
    project: ProjectDto,
    task: TaskDto,
    waiting: readonly BatchDto[],
  ): BatchDto | null {
    const joined = waitingCopyOfDependencies(task, waiting);
    refuseUnfinished(
      project.id,
      { title: task.title },
      unfinishedDependencies(
        db,
        [task],
        new Set([
          task.id,
          ...(joined ? listWorkstreams(db, { batchId: joined.id }).map((w) => w.taskId) : []),
        ]),
      ),
    );
    return joined;
  }

  /**
   * One task of a local project in a copy: the CUTTING row, its journal and its run in one write, then
   * the cut. While the project's copies fill its Most Tasks at Once, or another is waiting ahead of
   * it, or admission is held, the journal says `queued` and no cut is queued: `advanceCopyQueue` cuts
   * the copy in its turn. A task whose dependencies are all in a waiting copy joins that copy instead.
   */
  function startLocalCopy(project: ProjectDto, task: TaskDto): BatchDto {
    checkStartable(project, task);
    const plan = refuseLocalCopy(project, task);
    const teardownCommand = project.copyTeardownCommand ?? '';
    const waiting = queuedCopiesOf(db, project.id);
    const waits = behind.has(task.id);
    const joined = waits
      ? waitingCopyOfDependencies(task, waiting)
      : copyToJoin(project, task, waiting);
    if (joined) {
      ctx.state.write((w) => insertRun(w, task.id, plan, joined.id, own(task.id)));
      return joined;
    }
    const queued =
      waiting.length > 0 ||
      ctx.held() ||
      copySlots(db, project.id).holders.length >= project.maxLanes ||
      (waits && unfinishedDependencies(db, [task], new Set([task.id])).length > 0);
    const target = sharedLanding(project, [task], 'worktree');
    const root = madeWorktreeRoot(ctx.worktreeRoot);
    const plans: Plans = new Map([[task.id, plan]]);
    const batch = ctx.state.write((w) => {
      const id = mintId('Batch');
      const inserted = insertBatch(w, {
        id,
        projectId: project.id,
        title: task.title,
        ...target,
        worktreePath: worktreePathFor(root, project, batchBranchName(task.title, id)),
      });
      insertRun(w, task.id, plan, id, own(task.id));
      insertLocalCopy(w, {
        batchId: id,
        teardownCommand,
        ...(queued ? { step: CopyStep.Queued } : {}),
      });
      return inserted;
    });
    if (queued) advanceCopyQueue();
    else runCut(batch, (signal) => cutWorktree(ctx, batch.id, plans, signal));
    return batch;
  }

  /** The tasks of a batch that was not cut yet whose run in it has not ended, such as by a cancel. */
  function liveTasksOf(batch: BatchDto): TaskDto[] {
    return listWorkstreams(db, { batchId: batch.id })
      .filter((run) => !isTerminal(run.state))
      .map((run) => getTask(db, run.taskId));
  }

  /**
   * A queued copy holds several tasks only as a dependency join, so one that can no longer be a copy
   * leaves it alone: it works in Your folder by rule with its own reason and a queued run, which the
   * scheduler holds while any dependency is unfinished (`queueWait.dependency` in `launchQueued`), so it
   * starts only after the copy's work has landed. One that Auto-start pulled gets no run: it is placed
   * there with a card, for the builder's Start. A fit member that depends on a task that left cannot
   * be cut without it, so it goes back to the Board with the card naming that dependency. Every other
   * member stays in the copy. Answers whether any member is left to cut; when none is, the batch is gone.
   */
  function divertUnfit(
    project: ProjectDto,
    batch: BatchDto,
    tasks: readonly TaskDto[],
    unfit: ReadonlyMap<TaskId, string>,
  ): boolean {
    const away = new Set(unfit.keys());
    const displaced: TaskDto[] = [];
    for (let grew = true; grew;) {
      grew = false;
      for (const task of tasks)
        if (!away.has(task.id) && task.dependsOn.some((id) => away.has(id))) {
          away.add(task.id);
          displaced.push(task);
          grew = true;
        }
    }
    const staying = tasks.filter((t) => !away.has(t.id));
    const stayingIds = new Set(staying.map((t) => t.id));
    const plans = new Map([...unfit.keys()].map((id) => [id, planForStart(db, id)] as const));
    const cards = displaced.map((task) =>
      forTasks(
        startCards.unfinishedDependencies(unfinishedDependencies(db, [task], stayingIds)),
        [task.id],
        { title: task.title },
      ),
    );
    ctx.state.write((w) => {
      // A run 10db started by itself keeps its marks in Your folder.
      const marks = new Map<TaskId, RunOrigin>();
      for (const run of listWorkstreams(w.tx, { batchId: batch.id })) {
        if (isTerminal(run.state) || !away.has(run.taskId)) continue;
        if (getWorkstreamRow(w.tx, run.id).selfStarted)
          marks.set(run.taskId, { selfStarted: true, pulled: run.pulledAt !== null });
        const why = unfit.get(run.taskId);
        let reason = 'it waits for a task that left this copy for Your folder';
        if (why !== undefined)
          reason =
            run.pulledAt === null
              ? `it works in Your folder: ${why}`
              : `Auto-start won't start it in Your folder: ${why}`;
        transitionWorkstream(w, run.id, { to: WorkstreamState.Cancelled, fence: null, reason });
      }
      if (staying.length === 0) {
        deleteCuttingBatch(w, batch.id, 'no task of this copy can be a copy');
        forgetStartSiblings(w, batch.id);
      }
      for (const [id, reason] of unfit) {
        placeTaskByRule(w, id, { workspaceMode: WorkspaceMode.Shared, reason });
        // Auto-start never starts a task in Your folder: the builder's Start does.
        if (marks.get(id)?.pulled === true) {
          const card = forTasks(startCards.leftInFolder(reason), [id], {
            title: getTask(w.tx, id).title,
          });
          raiseIn(w, project.id, card);
          continue;
        }
        const plan = plans.get(id);
        if (plan) insertRun(w, id, plan, null, marks.get(id) ?? {});
      }
      for (const card of cards) raiseIn(w, project.id, card);
    });
    ctx.onWorkQueued();
    return staying.length > 0;
  }

  /**
   * Cuts a waiting copy as its turn comes: the settings that admitted its tasks are asked again, then
   * the journal opens and the cut is queued as a restart's recut is. Answers false when the copy was
   * not cut: one that has a task that cannot be a copy is deleted, that task goes to Your folder
   * with the reason (`divertUnfit`) and the others return to the Board; any other refusal deletes it
   * with a card naming its tasks.
   */
  function cutWaitingCopy(batch: BatchDto, tasks: readonly TaskDto[]): boolean {
    const project = getProject(db, batch.projectId);
    try {
      const unfit = new Map<TaskId, string>();
      for (const task of tasks) {
        const reason = copyUnfit(project, task);
        if (reason !== null) unfit.set(task.id, reason);
      }
      if (unfit.size > 0 && !divertUnfit(project, batch, tasks, unfit)) return false;
      const teardownCommand = project.copyTeardownCommand ?? '';
      ctx.state.write((w) => patchLocalCopy(w, batch.id, { step: CopyStep.Open, teardownCommand }));
    } catch (error) {
      ctx.state.write((w) => {
        deleteCuttingBatch(w, batch.id, 'its turn came and its copy was refused');
        forgetStartSiblings(w, batch.id);
        // In the same write, so a cancelled start always leaves its card.
        raiseIn(
          w,
          project.id,
          forTasks(
            startCards.notStarted(error),
            tasks.map((t) => t.id),
            { title: batch.title },
          ),
        );
      });
      return false;
    }
    recut(batch.id);
    return true;
  }

  function advanceCopyQueue(): void {
    const projects = new Set(queuedCopyBatchIds(db).map((id) => getBatch(db, id).projectId));
    for (const projectId of projects) {
      // A copy whose every task was cancelled while it waited goes, whatever is in progress.
      for (const batch of queuedCopiesOf(db, projectId))
        if (liveTasksOf(batch).length === 0)
          ctx.state.write((w) => {
            deleteCuttingBatch(w, batch.id, 'every task waiting for this copy was cancelled');
          });
      // A refused copy is deleted and takes no lane, so the loop goes on to the next in line.
      while (!ctx.held()) {
        const { holders, owed } = copySlots(db, projectId);
        // A copy that still waits for work outside it lets the ones behind it go first.
        const waiting = queuedCopiesOf(db, projectId).filter(
          (batch) => mergeBlockers(db, batch.id).length === 0,
        );
        // With the limit filled only a task a copy at work waits on goes, in that copy's slot.
        const next =
          holders.length < getProject(db, projectId).maxLanes
            ? waiting[0]
            : waiting.find((batch) => liveTasksOf(batch).some((task) => owed.has(task.id)));
        if (next === undefined) break;
        cutWaitingCopy(next, liveTasksOf(next));
      }
    }
  }

  /**
   * In a start's write: a batch whose tasks wait only for a merge is held, and no cut is begun; so is
   * one whose start may wait for any dependency (`behind`).
   */
  function holdIfWaiting(w: WriteContext, batchId: BatchId): void {
    const mayWait = listWorkstreamPlaces(w.tx, { batchId }).some((run) => behind.has(run.taskId));
    if (startsWaiting(w.tx, batchId) || (mayWait && mergeBlockers(w.tx, batchId).length > 0))
      holdForMerge(w, batchId);
  }

  /** A held batch's start is taken, so the cards an earlier refusal of its tasks raised are over. */
  function heldForMerge(batch: BatchDto, taskIds: Iterable<TaskId>): boolean {
    if (!isMergeWaiting(db, batch.id)) return false;
    resolveStartCards(db, ctx.inbox, batch.projectId, taskIds);
    return true;
  }

  function advanceMergeWaits(): void {
    for (const batchId of mergeWaitBatchIds(db)) {
      if (listWorkstreamPlaces(db, { batchId }).every((run) => isTerminal(run.state))) {
        ctx.state.write((w) => {
          deleteCuttingBatch(w, batchId, 'every task waiting for a merge was cancelled');
          forgetStartSiblings(w, batchId);
        });
        continue;
      }
      if (mergeBlockers(db, batchId).length > 0) continue;
      ctx.state.write((w) => {
        releaseMergeWait(w, batchId);
        // The cut begins now, so the time it has been cutting is counted from here.
        patchBatch(w, batchId, {});
      });
      recut(batchId);
    }
  }

  function recut(batchId: BatchId): void {
    const batch = getBatch(db, batchId);
    if (batch.state !== BatchState.Cutting) return;
    // The workstreams came QUEUED with the row and are still its own, so the tasks keep their place.
    const tasks = liveTasksOf(batch);
    const ids = new Map(tasks.map((task) => [task.id, null]));
    // What the start that made this batch made, so a sibling cut again with it is no use of the branch.
    const sameStart = startSiblings(db, batchId);
    runCut(batch, (signal) =>
      batch.worktreePath === null
        ? cut(batchId, tasks, ids, new Set(ids.keys()), signal, sameStart)
        : cutWorktree(ctx, batchId, ids, signal, sameStart),
    );
  }

  /** One part of a start: what it writes, in the start's one transaction, and the job it queues after. */
  interface StartStep {
    write(w: WriteContext): BatchDto;
    launch(batch: BatchDto): void;
  }

  function startBatch(projectId: ProjectId, raw: BatchStartInput, opts?: StartOptions): BatchDto[] {
    return raisingRefusal(opts, () =>
      asOwn(BatchStartInput.parse(raw).taskIds, opts, () =>
        startBatchApart(projectId, raw, undefined),
      ),
    );
  }

  /**
   * A local project starts only one task at a time, except a lone task sent with the `batchId` of its
   * own separate copy: while the copy is failed any open task reopens it as a fix; while it is open
   * only a dependent of a member or a pending follow-up of a member's run joins it. Anything else is
   * refused here, with the reason. A follow-up's join and the builder's Add a Fix Task send the same
   * request, so the two are told apart by what the task is, never by how it was sent.
   */
  function isCopyFixStart(project: ProjectDto, input: BatchStartInput): boolean {
    const [taskId] = input.taskIds;
    if (input.batchId === undefined || taskId === undefined || input.taskIds.length !== 1)
      return false;
    const batch = findBatch(db, input.batchId);
    if (
      batch === undefined ||
      batch.projectId !== project.id ||
      (batch.state !== BatchState.Open && batch.state !== BatchState.Failed) ||
      getLocalCopy(db, batch.id) === null
    )
      return false;
    if (batch.state === BatchState.Open && !belongsToOpenCopy(batch, getTask(db, taskId)))
      throw new InvalidError(
        'A separate copy takes a fix task only after it fails; start this task on its own',
      );
    return true;
  }

  /** Whether the task depends on a member of the copy or is a pending follow-up of a member's run. */
  function belongsToOpenCopy(batch: BatchDto, task: TaskDto): boolean {
    const members = new Set(listWorkstreams(db, { batchId: batch.id }).map((run) => run.taskId));
    if (task.dependsOn.some((id) => members.has(id))) return true;
    return pendingSkipFollowUps(db).some(
      (follow) =>
        follow.taskId === task.id &&
        getWorkstreamRow(db, follow.sourceWorkstreamId).batchId === batch.id,
    );
  }

  /** `apart` is a batch no goal join may offer, the one a task just left. */
  function startBatchApart(
    projectId: ProjectId,
    raw: BatchStartInput,
    apart: BatchId | undefined,
  ): BatchDto[] {
    const input = BatchStartInput.parse(raw);
    const project = getProject(db, projectId);
    if (project.delivery !== Delivery.PullRequest && !isCopyFixStart(project, input))
      throw new InvalidError(`${project.name} delivers locally; start its tasks one at a time`);
    const tasks = input.taskIds.map((id) => getTask(db, id));
    for (const task of tasks) checkStartable(project, task);
    // Phase 1: every part is checked before any is written, so a refused start leaves no batch.
    const { steps, placement } = prepare(project, input, tasks, undefined, apart);
    // Phase 2: one transaction writes each task's placement and every batch, then the jobs queue.
    const batches = ctx.state.write((w) => {
      for (const task of tasks) {
        const mode = placement(task);
        if (task.workspaceMode !== mode) patchTask(w, task.id, { workspaceMode: mode });
      }
      const written = steps.map((step) => step.write(w));
      // A join returns a batch that is already open; only the CUTTING ones are this start's cuts.
      recordStartSiblings(
        w,
        written.filter((b) => b.state === BatchState.Cutting).map((b) => b.id),
      );
      return written;
    });
    steps.forEach((step, i) => {
      const batch = batches[i];
      if (batch) step.launch(batch);
    });
    return batches;
  }

  /**
   * Splits the tasks by placement (one shared part, one copy part per group of tasks that share a
   * pull request) or, for a fix task sent with `batchId`, gives them that batch's placement. Each part
   * is checked here; none writes.
   */
  function prepare(
    project: ProjectDto,
    input: BatchStartInput,
    tasks: readonly TaskDto[],
    ending: BatchId | undefined,
    apart?: BatchId,
  ): {
    steps: StartStep[];
    placement: (task: TaskDto) => WorkspaceMode;
  } {
    if (input.batchId !== undefined) {
      const copy = copyBatchOf(project, input.batchId);
      if (copy) {
        // A separate copy admits its tasks as a start does: copies on, a gate, and a review step.
        if (getLocalCopy(db, copy.id) !== null)
          for (const task of tasks) refuseLocalCopy(project, task);
        return {
          steps: [prepareJoinWorktree(project, copy, tasks)],
          placement: () => WorkspaceMode.Worktree,
        };
      }
      // Anything else is the shared batch's join, or a refusal saying why it can't be.
      return {
        steps: [prepareShared(project, input.title, input.batchId, tasks, ending)],
        placement: () => WorkspaceMode.Shared,
      };
    }
    refuseCrossPlacementDependency(tasks, (card, taskIds) => {
      raise(
        ctx.inbox,
        project.id,
        forTasks(card, taskIds, input.title ? { title: input.title } : {}),
      );
    });
    // A task whose run was cancelled in a copy that kept its work starts again in that copy.
    const kept = planCancelledKept(db, tasks, apart ?? ending);
    const joinedMode = new Map<TaskId, WorkspaceMode>();
    const keptSteps = kept.joins.map(({ batch, tasks: again }): StartStep => {
      for (const task of again) joinedMode.set(task.id, WorkspaceMode.Worktree);
      return prepareJoinWorktree(project, batch, again);
    });
    // A task of a landing whose batch is open joins it (Shape spec §10.4), where that batch works.
    const landings = planLandings(db, kept.rest, ending);
    const joinSteps = landings.joins.map(({ batch, tasks: joining }): StartStep => {
      const mode = batchPlacement(batch);
      for (const task of joining) joinedMode.set(task.id, mode);
      return mode === WorkspaceMode.Worktree
        ? prepareJoinWorktree(project, batch, joining)
        : prepareShared(project, batch.title, batch.id, joining, ending);
    });
    const inCopy = (task: TaskDto): boolean => task.workspaceMode === WorkspaceMode.Worktree;
    // A task that ships with its goal joins the goal's open batch when it can; else it starts as usual.
    const shipping = goalShipping(db, project);
    const goalJoins = new Map<BatchId, { batch: BatchDto; tasks: TaskDto[] }>();
    const unjoined: TaskDto[] = [];
    let open: OpenGoalBatch<BatchDto>[] | undefined;
    for (const task of landings.rest) {
      const linked = tasks.some(
        (other) => task.dependsOn.includes(other.id) || other.dependsOn.includes(task.id),
      );
      const batch =
        inCopy(task) && !linked && shipping.ships(task)
          ? goalJoin(task, (open ??= openCopyBatches(db, project.id, [ending, apart])), shipping)
          : null;
      // A start that waits takes a batch of its own rather than be refused by one without its dependency.
      if (batch === null || (behind.has(task.id) && waitsOutside(task, batch))) {
        unjoined.push(task);
        continue;
      }
      const joining = goalJoins.get(batch.id) ?? { batch, tasks: [] };
      joining.tasks.push(task);
      goalJoins.set(batch.id, joining);
      joinedMode.set(task.id, WorkspaceMode.Worktree);
    }
    const goalJoinSteps = [...goalJoins.values()].map(({ batch, tasks: joining }) =>
      prepareJoinWorktree(project, batch, joining, true),
    );
    const inFolder = unjoined.filter((task) => task.workspaceMode === WorkspaceMode.Shared);
    const inCopies = unjoined.filter(inCopy);
    // Everything this request makes, so no batch of it counts another's tasks as use of its branch.
    const sameStart: SameStart = { tasks: new Set(tasks.map((t) => t.id)), batches: new Set() };
    return {
      steps: [
        ...keptSteps,
        ...joinSteps,
        ...goalJoinSteps,
        ...(inFolder.length > 0
          ? [prepareShared(project, input.title, undefined, inFolder, ending, sameStart)]
          : []),
        ...prepareWorktrees(
          project,
          inCopies,
          sameStart,
          landings.titles,
          startPairs(inCopies, shipping),
        ),
      ],
      placement: (task) => joinedMode.get(task.id) ?? task.workspaceMode,
    };
  }

  /** Whether the task depends on unfinished work that the batch does not hold. */
  function waitsOutside(task: TaskDto, batch: BatchDto): boolean {
    const members = listWorkstreams(db, { batchId: batch.id }).map((run) => run.taskId);
    return unfinishedDependencies(db, [task], new Set([task.id, ...members])).length > 0;
  }

  /**
   * The project's batch `batchId` when it is a separate copy's; none when it is the shared batch's
   * or names no batch (the shared join answers for those). A batch of another project, or one that
   * has finished, is refused here saying so, since the shared join can't tell what is wrong with it.
   */
  function copyBatchOf(project: ProjectDto, batchId: BatchId): BatchDto | undefined {
    const batch = findBatch(db, batchId);
    if (batch === undefined) return undefined;
    if (batch.projectId !== project.id)
      throw new ConflictError(`Batch "${batch.title}" is not a batch of ${project.name}`);
    // A finished copy may keep its worktree path (retiring keeps a worktree holding unseeded
    // ignored files), so the state alone decides; a shared batch's path is always null.
    if (!UNFINISHED_BATCH_STATES.includes(batch.state))
      throw new ConflictError(
        `Batch "${batch.title}" has finished; start these tasks again on their own`,
      );
    return batch.worktreePath !== null ? batch : undefined;
  }

  function prepareShared(
    project: ProjectDto,
    title: string,
    batchId: BatchId | undefined,
    tasks: readonly TaskDto[],
    ending: BatchId | undefined,
    sameStart?: SameStart,
  ): StartStep {
    // Nothing starts in Your folder while a separate copy's landing may have half written it.
    const landing = unfinishedCopiesOf(db, project.id).find((b) => {
      const copy = getLocalCopy(db, b.id);
      return copy !== null && isLivePromoting(copy);
    });
    if (landing !== undefined)
      throw new ConflictError(
        `Batch "${landing.title}": a landing is settling in your folder, so ${tasks.map((t) => t.title).join(', ')} can't start there yet. Start again once it has settled.`,
      );
    const unfinished = findUnfinishedBatch(db, project.id) ?? null;
    // A dry run before starting over treats the batch it will abandon as already gone.
    const existing = unfinished?.id === ending ? null : unfinished;
    if (batchId !== undefined && batchId !== existing?.id)
      throw new ConflictError(
        existing
          ? `Batch "${existing.title}" is the project's unfinished batch; add fix tasks to it`
          : 'The project has no unfinished batch to add these tasks to',
      );
    if (existing && isMergeWaiting(db, existing.id))
      throw new ConflictError(
        `Batch "${existing.title}" waits for ${mergeBlockers(db, existing.id)
          .map((wait) => wait.title)
          .join(
            ', ',
          )} to merge, and Your folder holds one batch at a time. Cancel its tasks to start others there, or start these once it has shipped`,
      );
    if (existing?.state === BatchState.Cutting || existing?.state === BatchState.Shipping)
      throw new ConflictError(
        `Batch "${existing.title}" is ${existing.state.toLowerCase()}; start again once it is open or has shipped`,
      );
    // Refused here, with the request, so nothing is cut for tasks that can't share a pull request.
    if (existing) joinsLanding(project, existing, tasks);
    const target = existing ? null : sharedLanding(project, tasks, 'branch');
    const shipped = existing ? null : shippedLandingNotice(db, tasks);
    const plans: Plans = new Map(tasks.map((t) => [t.id, planForStart(db, t.id)]));
    const inBatch = new Set<TaskId>([
      ...tasks.map((t) => t.id),
      ...(existing ? listWorkstreams(db, { batchId: existing.id }).map((w) => w.taskId) : []),
    ]);
    refuseUnfinished(
      project.id,
      { title, ...(batchId ? { batchId } : {}) },
      unfinishedDependencies(db, tasks, inBatch),
    );
    if (existing)
      return {
        write: (w) => {
          clearBatchNotice(w, existing.id, NOTICE_KEY.cancelledKept);
          return existing;
        },
        launch: (batch) => {
          queueJoin(batch, tasks, plans, inBatch, false);
        },
      };
    return {
      // Its workstreams come QUEUED with the CUTTING row, so each task is running from the moment
      // Start answers and its placement can't change under the cut. The scheduler waits while the
      // batch is not OPEN; a refused cut or a restart mid-cut cancels them with the row.
      write: (w) => {
        const inserted = insertBatch(w, {
          projectId: project.id,
          title,
          ...(target ?? { baseBranch: project.baseBranch, autoMerge: true }),
        });
        for (const [taskId, plan] of plans) insertRun(w, taskId, plan, inserted.id, own(taskId));
        holdIfWaiting(w, inserted.id);
        if (shipped) setBatchNotice(w, inserted.id, shipped);
        sameStart?.batches.add(inserted.id);
        return inserted;
      },
      launch: (batch) => {
        if (heldForMerge(batch, plans.keys())) return;
        runCut(batch, (signal) => cut(batch.id, tasks, plans, inBatch, signal, sameStart));
      },
    };
  }

  /**
   * One batch per group: tasks that build on each other or that `startLinks` join share a worktree and
   * a pull request, and the rest run apart. Each is inserted CUTTING with its worktree path and its
   * workstreams QUEUED, once every group passed the request's checks.
   */
  function prepareWorktrees(
    project: ProjectDto,
    tasks: readonly TaskDto[],
    sameStart: SameStart,
    landingTitles: ReadonlyMap<LandingGroupId, string>,
    startLinks: readonly (readonly [TaskId, TaskId])[],
  ): StartStep[] {
    if (tasks.length === 0) return [];
    const groups = groupByDependency(tasks, landingTitles, startLinks);
    // Tasks that share a worktree share a pull request, so they must land alike; checked for every
    // group before any batch is made.
    const targets = groups.map((group) => sharedLanding(project, group.tasks, 'worktree'));
    // Each group is titled after its own tasks, so a retry is too (the card keeps no title).
    refuseUnfinished(
      project.id,
      {},
      groups
        .flatMap((group) =>
          unfinishedDependencies(db, group.tasks, new Set(group.tasks.map((t) => t.id))),
        )
        .filter((blocked) => !behind.has(blocked.task.id)),
    );
    const plans = groups.map(
      (group): Plans => new Map(group.tasks.map((t) => [t.id, planForStart(db, t.id)])),
    );
    // The stored path is the one git makes the worktree at, so the pin store finds the batch by it.
    const root = madeWorktreeRoot(ctx.worktreeRoot);
    return groups.map((group, i): StartStep => {
      const groupPlans = plans[i] ?? new Map<TaskId, StepPlanDto>();
      const target = targets[i] ?? { baseBranch: project.baseBranch, autoMerge: true };
      const shipped = shippedLandingNotice(db, group.tasks);
      return {
        write: (w) => {
          const id = mintId('Batch');
          const inserted = insertBatch(w, {
            id,
            projectId: project.id,
            title: group.title,
            ...target,
            worktreePath: worktreePathFor(root, project, batchBranchName(group.title, id)),
          });
          for (const [taskId, plan] of groupPlans) insertRun(w, taskId, plan, id, own(taskId));
          holdIfWaiting(w, id);
          if (shipped) setBatchNotice(w, id, shipped);
          sameStart.batches.add(id);
          return inserted;
        },
        launch: (batch) => {
          if (heldForMerge(batch, groupPlans.keys())) return;
          runCut(batch, (signal) => cutWorktree(ctx, batch.id, groupPlans, signal, sameStart));
        },
      };
    });
  }

  /** A fix task joins the OPEN worktree batch it names, or reopens the FAILED one it names. */
  function prepareJoinWorktree(
    project: ProjectDto,
    batch: BatchDto,
    tasks: readonly TaskDto[],
    goal = false,
  ): StartStep {
    const copy = getLocalCopy(db, batch.id);
    // A landing that may have written the builder's folder takes no new run until it settles.
    if (copy !== null && isLivePromoting(copy))
      throw new ConflictError(
        `Batch "${batch.title}": a landing is settling in your folder. Start the task again once it has settled.`,
      );
    // A landing that waits wrote nothing, so a new run takes the batch back to open.
    const waiting = batch.state === BatchState.Shipping && copy?.wait != null;
    if (batch.state !== BatchState.Open && batch.state !== BatchState.Failed && !waiting)
      throw new ConflictError(
        `Batch "${batch.title}" is ${batch.state.toLowerCase()}; add fix tasks to it once it is open`,
      );
    joinsLanding(project, batch, tasks);
    const plans: Plans = new Map(tasks.map((t) => [t.id, planForStart(db, t.id)]));
    const inBatch = new Set<TaskId>([
      ...tasks.map((t) => t.id),
      ...listWorkstreams(db, { batchId: batch.id }).map((w) => w.taskId),
    ]);
    refuseUnfinished(
      project.id,
      // A goal join's Retry starts afresh, where the goal's join is decided again.
      goal ? { title: batch.title } : { title: batch.title, batchId: batch.id },
      unfinishedDependencies(db, tasks, inBatch),
    );
    return {
      write: (w) => {
        // The new run goes on from what a cancelled one left, so that notice has done its work.
        clearBatchNotice(w, batch.id, NOTICE_KEY.cancelledKept);
        if (!waiting) return batch;
        transitionBatch(w, batch.id, { to: BatchState.Failed, reason: 'a fix task joined' });
        resetCopyJournal(w, batch.id);
        return getBatch(w.tx, batch.id);
      },
      launch: () => {
        if (waiting) withdrawWaitCards(ctx, project.id, batch.id);
        queueJoin(batch, tasks, plans, inBatch, goal);
      },
    };
  }

  /** `request` is what Retry start repeats: the start's title, and the batch a join named. */
  function refuseUnfinished(
    projectId: ProjectId,
    request: Partial<StartRequest>,
    blocked: readonly BlockedTask[],
  ): void {
    if (blocked.length === 0) return;
    // Names the blocked tasks, so it folds on a repeat and closes once they start.
    const card = forTasks(
      startCards.unfinishedDependencies(blocked),
      blocked.map((b) => b.task.id),
      request,
    );
    throw new UnfinishedDependenciesError(projectId, card);
  }

  /**
   * Runs a start; a refusal for unfinished dependencies raises its card unless the caller answers
   * the builder with the refusal itself (`StartOptions.refusalAnswered`).
   */
  function raisingRefusal<T>(opts: StartOptions | undefined, start: () => T): T {
    try {
      return start();
    } catch (error) {
      if (error instanceof UnfinishedDependenciesError && opts?.refusalAnswered !== true)
        raise(ctx.inbox, error.projectId, error.card);
      throw error;
    }
  }

  /**
   * Refuses a task that cannot start now. `carrying` is the held run the start carries on, the one
   * running state a start accepts: that run ends in the write that inserts its successor.
   */
  function checkStartable(
    project: ProjectDto,
    task: TaskDto,
    carrying: WorkstreamId | undefined = carries.get(task.id)?.from,
  ): void {
    if (task.projectId !== project.id)
      throw new InvalidError(`Task ${task.title} belongs to another project`);
    if (task.status !== TaskStatus.Open)
      throw new ConflictError(`Task ${task.title} is ${task.status}`);
    // Checked here, before the cut, so a parked task never leaves a fresh branch checked out.
    if (task.boardColumnId !== null)
      throw new ConflictError(
        `Task ${task.title} is parked in ${getBoardColumn(db, task.boardColumnId).name}; move it to Backlog or Ready to start it`,
      );
    if (joining.has(task.id)) throw joiningRefusal(task);
    const latest = task.workstreamId ? getWorkstreamRow(db, task.workstreamId) : null;
    if (
      latest &&
      ACTIVE_STATES.includes(latest.state) &&
      !(latest.id === carrying && latest.state === WorkstreamState.Held)
    ) {
      const state =
        latest.state === WorkstreamState.WaitingHuman
          ? 'waiting for an answer'
          : latest.state === WorkstreamState.PausedLimit
            ? 'paused at a limit'
            : latest.state.toLowerCase();
      throw new ConflictError(`Task ${task.title} is already ${state} (run ${latest.id}).`);
    }
    // Checked here too, before the cut, so a pass task never leaves a fresh branch checked out.
    const pass = passHoldingTask(db, task);
    if (pass)
      throw new ConflictError(
        `Task ${task.title} is open in the UI Workbench, in "${pass.name}"; it runs there until it is removed, finished or discarded`,
      );
  }

  /** Cutting a branch (batch delivery spec §5): checks in order, then switch, then open. */
  function cut(
    batchId: BatchId,
    tasks: readonly TaskDto[],
    plans: CutTasks,
    inBatch: ReadonlySet<TaskId>,
    signal: AbortSignal,
    sameStart?: SameStart,
  ): Promise<void> {
    // One operation: the checkout's git dirs are read once for the cut, not once per git call. The cut moves
    // Your folder's branch, so it waits for a chat's turn and holds the folder meanwhile.
    return holdFolder(batchId, signal, () =>
      ctx.git.operation(() => cutSteps(batchId, tasks, plans, inBatch, signal, sameStart)),
    );
  }

  async function holdFolder(
    batchId: BatchId,
    signal: AbortSignal,
    run: () => Promise<void>,
  ): Promise<void> {
    const project = getProject(db, getBatch(db, batchId).projectId);
    let token: symbol;
    try {
      token = await reserveGitNaming(ctx, {
        projectId: project.id,
        batchId,
        what: 'cutting a branch in Your folder',
        signal,
      });
    } catch {
      // Stopped while waiting: the CUTTING row stays and startup cuts it again.
      return;
    }
    try {
      await run();
    } finally {
      ctx.folderHold.releaseGit(token);
    }
  }

  async function cutSteps(
    batchId: BatchId,
    tasks: readonly TaskDto[],
    plans: CutTasks,
    inBatch: ReadonlySet<TaskId>,
    signal: AbortSignal,
    sameStart?: SameStart,
  ): Promise<void> {
    const batch = getBatch(db, batchId);
    const project = getProject(db, batch.projectId);
    const refuse = (card: CardText): void => {
      // Cancels the workstreams the start inserted with the row, so its tasks can start again.
      ctx.state.write((w) => {
        deleteCuttingBatch(w, batchId, refusalReason(card));
        forgetStartSiblings(w, batchId);
        // In the same write, so a cancelled start always leaves its card.
        raiseIn(w, project.id, forTasks(card, plans.keys(), { title: batch.title }));
      });
    };
    // A shutdown mid-cut leaves the CUTTING row; startup cuts it again (`recoverBatches`).
    const stopped = (): boolean => signal.aborted;
    if (stopped()) return;
    try {
      // Only lanes in the project's own checkout: the cut moves its branch under their files. A
      // lane in a separate copy edits other files.
      const lanes = lanesInProjectCheckout(db, project);
      if (lanes > 0) {
        refuse(startCards.lanesRunning(project, lanes));
        return;
      }
      const filters = await ctx.git.filtersIn(project.repoPath, 'HEAD');
      if (filters.length > 0) {
        refuse(startCards.usesFilters(project, filters));
        return;
      }
      const dirty = await ctx.git.changedPaths(project.repoPath);
      if (dirty.length > 0) {
        refuse(startCards.dirtyCheckout(project, dirty));
        return;
      }
      if ((await ctx.git.remoteUrl(project.repoPath, 'origin')) === null) {
        refuse(startCards.noOrigin(project));
        return;
      }
      // The repository gh is told about comes from origin's pinned push URL, never from gh reading
      // the checkout's remotes. An origin added or changed since the pin is refused here with a card
      // that offers it for trust.
      const repo = githubRepoOf(await ctx.git.pinnedPushUrl(project.repoPath));
      if (repo === null) {
        refuse(startCards.repoUnknown(project));
        return;
      }
      try {
        const missing = await missingLandingBranch(ctx, project, batch, signal);
        if (missing) {
          refuse(missing);
          return;
        }
        await ctx.git.fetch(project.repoPath, batch.baseBranch, networkCall(ctx, signal));
      } catch (error) {
        if (!stopped()) refuse(startCards.fetchFailed(batch.baseBranch, error));
        return;
      }
      // Not a refusal: the builder may mean to land in a branch that is behind, or that nothing
      // else uses. A notice on the batch's tasks names it.
      for (const notice of await landingWarnings(ctx, project, batch, inBatch, signal, sameStart)) {
        if (stopped()) break;
        try {
          showNotice(ctx.state, batchId, notice);
        } catch (error) {
          ctx.logger.warn({ batchId, err: error }, 'landing notice not written');
        }
      }
      const call = ghCall(ctx, signal);
      try {
        await ctx.gh.authStatus(call);
      } catch (error) {
        if (!stopped()) refuse(startCards.ghUnavailable(error));
        return;
      }
      const unmerged = await unmergedDependencies({
        db,
        gh: ctx.gh,
        call,
        tasks,
        inBatch,
        batchId,
      });
      if (unmerged.length > 0) {
        refuse(startCards.unmergedDependencies(unmerged));
        return;
      }
      if (stopped()) return;
      const branch = batchBranchName(batch.title, batch.id);
      // Where the checkout was, so it goes back there when the batch ends (returnCheckout).
      const from = await ctx.git.switchNewBranch(
        project.repoPath,
        branch,
        `origin/${batch.baseBranch}`,
      );
      const baseSha = await ctx.git.head(project.repoPath);
      ctx.state.write((w) => {
        patchBatch(w, batchId, {
          branch,
          baseSha,
          repo,
          returnBranch: from?.branch ?? null,
          returnSha: from?.sha ?? null,
        });
        // Its workstreams came QUEUED with the row; opening the batch lets the scheduler launch them.
        transitionBatch(w, batchId, { to: BatchState.Open, reason: 'branch cut' });
        forgetStartSiblings(w, batchId);
      });
      ctx.logger.info(
        { batchId, projectId: project.id, branch, baseSha, repo },
        'batch branch cut',
      );
      for (const id of plans.keys()) lostCarry.delete(id);
      resolveStartCards(db, ctx.inbox, project.id, plans.keys());
      ctx.onWorkQueued();
    } catch (error) {
      if (!stopped()) refuse(startCards.notStarted(error));
    }
  }

  /** Joining or reopening (batch delivery spec §5): only the branch is checked; the rest holds by construction. */
  async function join(
    batchId: BatchId,
    tasks: readonly TaskDto[],
    plans: Plans,
    inBatch: ReadonlySet<TaskId>,
    signal: AbortSignal,
    goal: boolean,
  ): Promise<JoinOutcome> {
    const batch = getBatch(db, batchId);
    const project = getProject(db, batch.projectId);
    // A FAILED worktree batch reopens once its worktree is whole, which replaces the branch check.
    const reopening = batch.state === BatchState.Failed && batch.worktreePath !== null;
    // Every refusal names the tasks it refused; the API already answered 202 for them.
    const refuse = (card: CardText): void => {
      raise(ctx.inbox, project.id, forTasks(card, plans.keys(), { title: batch.title, batchId }));
    };
    // A function, so the checks after an await are not narrowed away by the one before it.
    const stopped = (): boolean => signal.aborted;
    // The runs go on from what the cancelled ones left, so a kept-work notice written since the start
    // took it off (another join of the batch added no run) has done its work.
    const addRuns = (w: WriteContext): void => {
      clearBatchNotice(w, batchId, NOTICE_KEY.cancelledKept);
      for (const [taskId, plan] of plans) insertRun(w, taskId, plan, batchId, own(taskId), true);
    };
    if (stopped()) {
      refuse(startCards.joinInterrupted(batch));
      return JoinOutcome.Done;
    }
    try {
      if (!reopening) {
        const checkout = batchCheckout(db, batch);
        const current = await ctx.git.currentBranch(checkout);
        if (current !== batch.branch) {
          if (goal) return JoinOutcome.StartFresh;
          refuse(startCards.folderElsewhere(batch, current, checkout));
          return JoinOutcome.Done;
        }
      }
      const call = ghCall(ctx, signal);
      const unmerged = await unmergedDependencies({
        db,
        gh: ctx.gh,
        call,
        tasks,
        inBatch,
        batchId,
      });
      if (unmerged.length > 0) {
        // A goal's task only has to wait: in a batch of its own it is held until the merge.
        if (goal && unmerged.every((u) => u.pullRequest?.state === PrState.Open))
          return JoinOutcome.StartFresh;
        refuse(startCards.unmergedDependencies(unmerged));
        return JoinOutcome.Done;
      }
      if (stopped()) {
        refuse(startCards.joinInterrupted(batch));
        return JoinOutcome.Done;
      }
      if (reopening) {
        const opened = await reopenWhenWhole(ctx, batchId, 'a fix task joined', signal, addRuns);
        if (opened) resolveStartCards(db, ctx.inbox, project.id, plans.keys());
        else
          refuse(
            stopped()
              ? startCards.joinInterrupted(batch)
              : startCards.notJoined(batch, 'the batch did not reopen'),
          );
        return JoinOutcome.Done;
      }
      ctx.state.write((w) => {
        const now = getBatch(w.tx, batchId);
        // A worktree batch reopens only once its worktree is whole again, which `reopening` does.
        if (now.state === BatchState.Failed && now.worktreePath === null)
          transitionBatch(w, batchId, {
            to: BatchState.Open,
            patch: { failure: null },
            reason: 'a fix task joined',
          });
        else if (now.state !== BatchState.Open) {
          if (goal) throw new GoalJoinStaleError();
          throw new ConflictError(`Batch "${now.title}" is ${now.state.toLowerCase()} now`);
        }
        addRuns(w);
      });
      resolveStartCards(db, ctx.inbox, project.id, plans.keys());
      ctx.onWorkQueued();
      return JoinOutcome.Done;
    } catch (error) {
      if (error instanceof GoalJoinStaleError) return JoinOutcome.StartFresh;
      refuse(stopped() ? startCards.joinInterrupted(batch) : startCards.notJoined(batch, error));
      return JoinOutcome.Done;
    }
  }

  return {
    startBatch,
    startApart: (projectId, input, apart) =>
      raisingRefusal(undefined, () => startBatchApart(projectId, input, apart)),
    startTask(taskId, opts) {
      const task = getTask(db, taskId);
      const project = getProject(db, task.projectId);
      if (opts?.carry !== undefined) carries.set(taskId, opts.carry);
      else lostCarry.delete(taskId);
      if (opts?.afterDependencies === true) behind.add(taskId);
      try {
        if (isCopyTask(project, task))
          return raisingRefusal(opts, () =>
            asOwn([taskId], opts, () => startLocalCopy(project, task)),
          );
        const [batch] = startBatch(task.projectId, { title: task.title, taskIds: [taskId] }, opts);
        if (!batch) throw new InvalidError(`Task ${task.title} did not start`);
        return batch;
      } catch (error) {
        // A refused start writes nothing, so the held run stays and nothing is carried.
        if (carries.delete(taskId)) lostCarry.add(taskId);
        throw error;
      } finally {
        behind.delete(taskId);
      }
    },
    refuseIfJoining,
    joiningProblem,
    copyUnfit,
    refuseStart(taskId, ending, carrying, opts) {
      raisingRefusal(opts, () => {
        const task = getTask(db, taskId);
        const project = getProject(db, task.projectId);
        checkStartable(project, task, carrying);
        // Every start runs a plan, also one in Your folder, which nothing below builds.
        planForStart(db, task.id);
        if (isCopyTask(project, task)) {
          // A task that cannot be a copy starts in Your folder, so nothing here refuses it.
          if (copyUnfit(project, task) === null)
            copyToJoin(project, task, queuedCopiesOf(db, project.id));
          return;
        }
        if (project.delivery !== Delivery.PullRequest) return;
        // The steps are only built, never written or launched.
        prepare(
          project,
          BatchStartInput.parse({ title: task.title, taskIds: [taskId] }),
          [task],
          ending,
        );
      });
    },
    recut,
    advanceCopyQueue,
    advanceMergeWaits,
    retry(id, note, options) {
      refuseIfJoining(getWorkstreamRow(db, id).taskId);
      refuseMovedRetry(id);
      // A revert a stopped Ship without it left on the branch is known only to the batch's left-out
      // card, so the run's session is told of it from there when the revert covers the run.
      const run = getWorkstream(db, id);
      // A waiting landing the retry resets leaves its wait cards behind unless they are withdrawn.
      const waitingBatch = ((): BatchDto | null => {
        if (run.batchId === null) return null;
        const b = getBatch(db, run.batchId);
        return b.state === BatchState.Shipping && getLocalCopy(db, b.id)?.wait != null ? b : null;
      })();
      const kept = run.batchId === null ? null : keptRevertOf(db, getBatch(db, run.batchId));
      const retried = retryWorkstream(
        ctx.state,
        id,
        note,
        kept?.covers.includes(id) ? kept.revert : null,
        options,
      );
      if (waitingBatch !== null) withdrawWaitCards(ctx, waitingBatch.projectId, waitingBatch.id);
      // A stopped Ship without it's card belongs to the batch, so closing the run's cards misses it.
      const { batchId } = retried;
      if (batchId !== null)
        ctx.state.write((w) => {
          settleRetriedLeftOutCard(w, getBatch(w.tx, batchId));
        });
      // The run's failed card, and any other card it left open, closes: the retried run raises its own.
      ctx.inbox.cancelForWorkstream(id);
      if (retried.batchId !== null) reopen(retried.batchId);
      return retried;
    },
    reopen,
  };
}
