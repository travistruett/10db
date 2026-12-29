import {
  BatchState,
  Delivery,
  QueueWaitKind,
  WorkspaceMode,
  WorkstreamState,
  JudgeOutcome,
  type AccountId,
  type BatchDto,
  type ProjectDto,
  type ProjectId,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import {
  countLanes,
  countPulledTasks,
  dependencyWaits,
  findUnfinishedBatch,
  getAccountRow,
  isMergeWaiting,
  getTask,
  getWorkstream,
  listActiveProjects,
  listOwedTasks,
  listQueuedProjectRuns,
  listUnfinishedBatches,
  placeTaskByRule,
  recordJudgeOutcome,
  type LaneCounts,
  type QueuedProjectRun,
} from '@10db/db';
import { dayOf, unready, type AccountRuntime, type AutoCeiling } from '../accounts';
import type { Clock } from '../clock';
import {
  askShipTogether,
  awaitsMergedDependency,
  folderLanding,
  heldFollowUps,
  recordShipTogether,
  shipPartners,
  START_REFUSED_OF_THESE_TASKS,
  type ShipTogetherCall,
  type ShipTogetherJudge,
} from '../delivery';
import type { StateStore } from '../events';
import { cardsResolvedByEvent, type AutoCeilingCards, type AutoStartNotices } from '../inbox';
import { StartGateAnswer, type LinearStartGate } from '../linear';
import type { Logger } from '../log';
import { nextToPull } from '../picker';
import { proposeCandidates } from '../team';
import { roomForLane } from './lane-room';
import type { QueueWaits } from './queue-waits';

/** The states of a run that goes no further until the builder answers, releases or retries it. */
const NEEDS_BUILDER: readonly WorkstreamState[] = [
  WorkstreamState.WaitingHuman,
  WorkstreamState.Held,
  WorkstreamState.Failed,
];

export interface LanePullDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly caps: { readonly global: number };
  /** What the tick found each queued run waiting for. */
  readonly waits: Pick<QueueWaits, 'get'>;
  /** A capacity hold (load, disk, memory) or a waiting update: nothing new starts. */
  readonly held: () => boolean;
  readonly accounts: Pick<AccountRuntime, 'pauseOf'>;
  /** The account whose browser sign-in is under way. */
  readonly connecting?: () => { readonly accountId: AccountId } | null;
  /** The daily ceiling of the work 10db starts by itself, which a pulled run counts toward. */
  readonly ceiling: Pick<AutoCeiling, 'reached'> & Pick<AutoCeilingCards, 'raise'>;
  readonly notices: AutoStartNotices;
  readonly joiningProblem: (taskId: TaskId) => string | null;
  /** Why a local project's task can't be a separate copy; null when it can. */
  readonly copyUnfit: (project: ProjectDto, task: TaskDto) => string | null;
  /**
   * Whether Auto-start may take the task: clear, being checked, or held. The task's Linear issue holds
   * it, and so does a merged pull request that appears to have done its work.
   */
  readonly gate: Pick<LinearStartGate, 'answer'>;
  /** Starts the task as the Board's Start does, marked as pulled. Throws when the start is refused. */
  readonly start: (task: TaskDto) => void;
  /** The judge's grouping of two Ready tasks into one pull request; without it each starts alone. */
  readonly together?: {
    readonly judge: ShipTogetherJudge;
    /** Starts both in one start, marked as pulled. Throws when the start is refused. */
    readonly start: (tasks: readonly [TaskDto, TaskDto]) => BatchDto[];
    /** Asks for another pass once the question is answered. */
    readonly wake: () => void;
  };
  readonly logger: Logger;
}

export interface LanePull {
  /**
   * Starts at most one Ready task, of the project with the fewest lanes that can take one, or two the
   * judge says ship in one pull request.
   */
  run(): void;
  /** Ends the questions being asked, so nothing is written after it. */
  stop(): Promise<void>;
}

/** A project's one question about a pair: `answer` is undefined while the model is asked. */
interface Question {
  readonly leadId: TaskId;
  readonly partnerId: TaskId;
  answer?: ShipTogetherCall | null;
}

/**
 * Keeps free lanes full in the projects with Auto-start on. It runs after a tick's launches, so a lane
 * still free has nothing queued that could take it. It starts one task a pass and never a second one
 * while the first has not launched, or is cutting or joining; each check of the project leaves it alone
 * and writes nothing, and none asks `AccountRuntime.blocked`, which raises cards. It never starts a
 * task in Your folder: a copy task that would end up there is placed there instead and left.
 */
export function createLanePull(deps: LanePullDeps): LanePull {
  const db = deps.state.db;
  /**
   * The tasks a start was tried for, by project, so a refused start is not tried again while the
   * project's setting stays on. A join writes its run later and a refused one writes none.
   */
  const tried = new Map<ProjectId, Set<TaskId>>();
  const questions = new Map<ProjectId, Question>();
  const asking = new Set<Promise<void>>();
  const stopping = new AbortController();

  /** Marks an answer that grouped two tasks and was never applied. */
  function unused(answer: ShipTogetherCall | null | undefined): void {
    if (answer?.together !== true) return;
    deps.state.write((w) => {
      recordJudgeOutcome(w, answer.callId, JudgeOutcome.Stopped);
    });
  }

  function drop(projectId: ProjectId): void {
    const question = questions.get(projectId);
    questions.delete(projectId);
    unused(question?.answer);
  }

  /** Asks off the tick, which stays synchronous: a plan login's answer can take a minute. */
  function ask(
    together: NonNullable<LanePullDeps['together']>,
    lead: TaskDto,
    partner: TaskDto,
  ): void {
    const question: Question = { leadId: lead.id, partnerId: partner.id };
    questions.set(lead.projectId, question);
    const done = askShipTogether(together.judge, db, lead, partner, stopping.signal)
      .catch((error: unknown) => {
        deps.logger.warn(
          { taskId: lead.id, err: error instanceof Error ? error.message : String(error) },
          'Auto-start could not ask whether two tasks ship together',
        );
        return null;
      })
      .then((answer) => {
        if (questions.get(lead.projectId) !== question) {
          unused(answer);
          return;
        }
        question.answer = answer;
        if (!stopping.signal.aborted) together.wake();
      })
      .finally(() => asking.delete(done));
    asking.add(done);
  }

  /**
   * Whether a start this pull made was refused and its card is still open: what refused it (a dirty
   * checkout, no sign-in to GitHub, a wrong branch) would refuse the next task too. A refusal whose
   * cause is in its tasks alone holds nothing: `tried` keeps the pull off those tasks.
   */
  function refusedStartOpen(projectId: ProjectId): boolean {
    return cardsResolvedByEvent(db, projectId).some(
      ({ item, when }) =>
        when.event === 'tasks_started' &&
        item.detail?.[START_REFUSED_OF_THESE_TASKS] !== true &&
        when.taskIds.some((id) => {
          if (tried.get(projectId)?.has(id)) return true;
          const run = getTask(db, id).workstreamId;
          return run !== null && getWorkstream(db, run).pulledAt !== null;
        }),
    );
  }

  /**
   * Whether a queued run waits for a lane, by what the tick that just ran found. A run that waits for
   * another task or for the builder does not, and holds nothing here: its task has an unmet
   * dependency or is parked, its wait can't end by itself, or the run it waits behind (for a claim or
   * its turn) waits for the builder or failed. A run this pull started that has not launched always
   * counts, whatever it waits for, so no second task is pulled behind it. Nor does a run in a batch
   * held for a merge, whatever its own task depends on.
   */
  function waitsForLane(run: QueuedProjectRun): boolean {
    if (run.batchId !== null && isMergeWaiting(db, run.batchId)) return false;
    if (run.parked || dependencyWaits(db, run.taskId).length > 0) return false;
    if (run.pulledUnstarted) return true;
    const wait = deps.waits.get(run.id);
    if (wait === undefined) return true;
    if (wait.endless) return false;
    if (wait.kind !== QueueWaitKind.Claim && wait.kind !== QueueWaitKind.Turn) return true;
    const behind = wait.on?.workstreamId ?? null;
    return behind === null || !NEEDS_BUILDER.includes(getWorkstream(db, behind).state);
  }

  /** Whether the project has a free lane, nothing waiting for one and an account that can start. */
  function canTake(project: ProjectDto, lanes: LaneCounts): boolean {
    const question = questions.get(project.id);
    if (question !== undefined && question.answer === undefined) return false;
    // A pass's pages are not listed: they wait for the builder and run in the pass's lanes.
    if (listQueuedProjectRuns(db, project.id).some(waitsForLane)) return false;
    if (
      listUnfinishedBatches(db, project.id).some(
        (batch) =>
          batch.state === BatchState.Cutting &&
          batch.passId === null &&
          !isMergeWaiting(db, batch.id),
      )
    )
      return false;
    if ([...(tried.get(project.id) ?? [])].some((id) => deps.joiningProblem(id) !== null))
      return false;
    const account = getAccountRow(db, project.accountId);
    const room = roomForLane(lanes, {
      projectId: project.id,
      accountId: account.id,
      pass: null,
      global: deps.caps.global,
      maxLanes: project.maxLanes,
      accountCap: account.laneCap,
    });
    return (
      room &&
      account.id !== deps.connecting?.()?.accountId &&
      deps.accounts.pauseOf(account.id) === null &&
      unready(account) === null &&
      !refusedStartOpen(project.id)
    );
  }

  /**
   * Why Start would run a copy task in Your folder all the same: a local project's task that can't be
   * a copy moves there, and a pull-request project's task joins its landing's open batch there.
   */
  function folderBound(project: ProjectDto, task: TaskDto): string | null {
    if (task.workspaceMode !== WorkspaceMode.Worktree) return null;
    if (project.delivery === Delivery.Local) return deps.copyUnfit(project, task);
    const batch = folderLanding(db, task);
    return batch === null ? null : `its landing's batch "${batch.title}" works in Your folder`;
  }

  /**
   * Whether the task would start in Your folder. If so it is placed there with the reason, so its card
   * says why Auto-start leaves it and the builder's Start still runs it.
   */
  function leftForBuilder(project: ProjectDto, task: TaskDto): boolean {
    try {
      const reason = folderBound(project, task);
      if (reason === null) return false;
      deps.state.write((w) =>
        placeTaskByRule(w, task.id, { workspaceMode: WorkspaceMode.Shared, reason }),
      );
    } catch (error) {
      // Passed over all the same, so one such task never stops the pull.
      deps.logger.warn(
        { taskId: task.id, err: error instanceof Error ? error.message : String(error) },
        'Auto-start could not place a task',
      );
    }
    return true;
  }

  /** Whether Your folder's one batch is held for a merge, so Start refuses another task there. */
  function folderHeld(project: ProjectDto, task: TaskDto): boolean {
    if (task.workspaceMode !== WorkspaceMode.Shared) return false;
    const batch = findUnfinishedBatch(db, project.id);
    return batch !== undefined && isMergeWaiting(db, batch.id);
  }

  /**
   * Whether a pull-request project's task is not to be started now: its dependency's code is not on the
   * base branch by the PR watch's last read, or Your folder is held. It is not tried, so it is pulled
   * once that changes.
   */
  function notStartable(project: ProjectDto, task: TaskDto): boolean {
    if (project.delivery !== Delivery.PullRequest) return false;
    return awaitsMergedDependency(db, task) || folderHeld(project, task);
  }

  /**
   * The project's next task to start of those `mayTake` lets through. A task the gate holds is passed
   * over, and is not tried, so it is pulled once what holds it changes. While the first task that could
   * start is being checked, the answer is `Checking` and nothing below it is taken: the order holds
   * until the check answers.
   */
  function nextTask(
    project: ProjectDto,
    candidates: ReturnType<typeof proposeCandidates>['candidates'],
    mayTake: (task: TaskDto) => boolean,
  ): TaskDto | typeof StartGateAnswer.Checking | null {
    // Read once a task passes the picker's own rules, which on most ticks none does.
    let owed: ReadonlySet<TaskId> | null = null;
    let held: ReadonlySet<TaskId> | null = null;
    const tasks = new Map(candidates.map((candidate) => [candidate.task.id, candidate.task]));
    // Set from inside the callback, so held in an object the type checker does not narrow.
    const read = { checking: false };
    const next = nextToPull(candidates, (id) => {
      if (read.checking) return true;
      if (tried.get(project.id)?.has(id)) return true;
      owed ??= new Set(listOwedTasks(db).map((t) => t.id));
      held ??= heldFollowUps(db);
      if (owed.has(id) || held.has(id)) return true;
      if (deps.joiningProblem(id) !== null) return true;
      const task = tasks.get(id);
      if (task === undefined) return true;
      if (!mayTake(task)) return true;
      const gate = deps.gate.answer(task);
      if (gate === StartGateAnswer.Checking) read.checking = true;
      return gate !== StartGateAnswer.Clear;
    });
    return read.checking ? StartGateAnswer.Checking : (next?.task ?? null);
  }

  /**
   * The next task below `lead` that the rules let share its pull request, or the one named. The rules
   * pass only a copy task outside a landing, so none of them would start in Your folder.
   */
  function partnerFor(
    project: ProjectDto,
    candidates: ReturnType<typeof proposeCandidates>['candidates'],
    lead: TaskDto,
    named?: TaskId,
  ): TaskDto | typeof StartGateAnswer.Checking | null {
    const pairs = shipPartners(db, project);
    return nextTask(
      project,
      candidates,
      (task) =>
        (named === undefined || task.id === named) &&
        pairs(lead, task) &&
        !notStartable(project, task),
    );
  }

  /** Marks the tasks tried and starts them; a refused start leaves them on the Board. */
  function attempt(project: ProjectDto, tasks: readonly TaskDto[], start: () => void): void {
    const seen = tried.get(project.id) ?? new Set<TaskId>();
    for (const task of tasks) seen.add(task.id);
    tried.set(project.id, seen);
    try {
      start();
    } catch (error) {
      // The tasks stay on the Board, where the builder can start them.
      deps.logger.warn(
        {
          taskIds: tasks.map((task) => task.id),
          err: error instanceof Error ? error.message : String(error),
        },
        'Auto-start could not start a task',
      );
    }
  }

  /** Starts the project's next task, or says which limit holds it back. True once a start was tried. */
  function pull(project: ProjectDto): boolean {
    const { day, start, end } = dayOf(deps.clock.now());
    const pulled = countPulledTasks(db, project.id, start.toISOString(), end.toISOString());
    const spent = pulled >= project.autoStartPerDay;
    if (spent && deps.notices.raised(project, day)) return false;
    if (!canTake(project, countLanes(db))) return false;
    const { candidates } = proposeCandidates(db, project.id, 0);
    const first = nextTask(
      project,
      candidates,
      (next) => !leftForBuilder(project, next) && !notStartable(project, next),
    );
    const task = first === StartGateAnswer.Checking ? null : first;
    if (task === null || questions.get(project.id)?.leadId !== task.id) drop(project.id);
    if (task === null) return false;
    if (spent) {
      deps.notices.raise(project, day, task.title);
      return false;
    }
    // Over the spend ceiling the run would only wait, so none is made: the ceiling's own card asks.
    if (deps.ceiling.reached(project.id) !== null) {
      deps.ceiling.raise(project.id, [{ title: task.title }]);
      return false;
    }
    // A pair is two of the day's pulls.
    const room = pulled + 2 <= project.autoStartPerDay;
    const asked = questions.get(project.id);
    const { together } = deps;
    if (asked === undefined && room && together !== undefined && !together.judge.off) {
      const partner = partnerFor(project, candidates, task);
      // The pick waits while the partner is checked.
      if (partner === StartGateAnswer.Checking) return false;
      if (partner !== null) {
        ask(together, task, partner);
        return false;
      }
    }
    const answer = asked?.answer;
    const partner =
      room && answer?.together === true
        ? partnerFor(project, candidates, task, asked?.partnerId)
        : null;
    if (partner === StartGateAnswer.Checking) return false;
    if (together === undefined || answer?.together !== true || partner === null) {
      drop(project.id);
      attempt(project, [task], () => {
        deps.start(task);
      });
      return true;
    }
    questions.delete(project.id);
    let batches: readonly BatchDto[] = [];
    attempt(project, [task, partner], () => {
      batches = together.start([task, partner]);
    });
    const [batch, second] = batches;
    if (batch === undefined || second !== undefined) unused(answer);
    else
      deps.state.write((w) => {
        recordShipTogether(w, answer.callId, batch.id, [task.id, partner.id]);
      });
    return true;
  }

  return {
    run() {
      const lanes = countLanes(db).byProject;
      const projects = listActiveProjects(db).sort(
        (a, b) => (lanes.get(a.id) ?? 0) - (lanes.get(b.id) ?? 0),
      );
      for (const project of projects) {
        if (project.autoStart) continue;
        tried.delete(project.id);
        drop(project.id);
      }
      if (deps.held()) return;
      for (const project of projects) if (project.autoStart && pull(project)) return;
    },
    async stop() {
      stopping.abort();
      await Promise.all(asking);
      for (const projectId of [...questions.keys()]) drop(projectId);
    },
  };
}
