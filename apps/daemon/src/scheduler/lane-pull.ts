import {
  BatchState,
  Delivery,
  QueueWaitKind,
  WorkspaceMode,
  WorkstreamState,
  type AccountId,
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
  getTask,
  getWorkstream,
  listActiveProjects,
  listOwedTasks,
  listQueuedProjectRuns,
  listUnfinishedBatches,
  type LaneCounts,
  type QueuedProjectRun,
} from '@10db/db';
import { dayOf, unready, type AccountRuntime, type AutoCeiling } from '../accounts';
import type { Clock } from '../clock';
import {
  awaitsMergedDependency,
  lanesInProjectCheckout,
  START_REFUSED_OF_THESE_TASKS,
} from '../delivery';
import type { StateStore } from '../events';
import { cardsResolvedByEvent, type AutoCeilingCards, type AutoStartCards } from '../inbox';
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
  readonly cards: AutoStartCards;
  readonly joiningProblem: (taskId: TaskId) => string | null;
  /** Starts the task as the Board's Start does, marked as pulled. Throws when the start is refused. */
  readonly start: (task: TaskDto) => void;
  readonly logger: Logger;
}

export interface LanePull {
  /** Starts at most one Ready task, of the project with the fewest lanes that can take one. */
  run(): void;
}

/**
 * Keeps free lanes full in the projects with Auto-start on. It runs after a tick's launches, so a lane
 * still free has nothing queued that could take it. It starts one task a pass and never a second one
 * while the first has not launched, or is cutting or joining; each check leaves the project alone and
 * writes nothing, and none asks `AccountRuntime.blocked`, which raises cards.
 */
export function createLanePull(deps: LanePullDeps): LanePull {
  const db = deps.state.db;
  /**
   * The tasks a start was tried for, by project, so a refused start is not tried again while the
   * project's setting stays on. A join writes its run later and a refused one writes none.
   */
  const tried = new Map<ProjectId, Set<TaskId>>();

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
   * counts, whatever it waits for, so no second task is pulled behind it.
   */
  function waitsForLane(run: QueuedProjectRun): boolean {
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
    // A pass's pages are not listed: they wait for the builder and run in the pass's lanes.
    if (listQueuedProjectRuns(db, project.id).some(waitsForLane)) return false;
    if (
      listUnfinishedBatches(db, project.id).some(
        (batch) => batch.state === BatchState.Cutting && batch.passId === null,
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
   * Whether a pull-request project's task can't start now, which Start would refuse or not do: its
   * task in Your folder while that folder is taken, or a task whose dependency's code is not on the
   * base branch by the PR watch's last read. Neither is tried, so it is pulled once that changes.
   */
  function notStartable(project: ProjectDto, task: TaskDto): boolean {
    if (project.delivery !== Delivery.PullRequest) return false;
    const shared = task.workspaceMode === WorkspaceMode.Shared;
    const batch = shared ? findUnfinishedBatch(db, project.id) : undefined;
    // An open batch takes the task; with none, a new branch can't be cut under another lane's files.
    if (
      shared &&
      (batch ? batch.state !== BatchState.Open : lanesInProjectCheckout(db, project) > 0)
    )
      return true;
    return awaitsMergedDependency(db, task, batch?.id ?? null);
  }

  function nextTask(project: ProjectDto): TaskDto | null {
    const owed = new Set(listOwedTasks(db).map((t) => t.id));
    const { candidates } = proposeCandidates(db, project.id, 0);
    const next = nextToPull(candidates, (id) => {
      if (owed.has(id) || tried.get(project.id)?.has(id)) return true;
      if (deps.joiningProblem(id) !== null) return true;
      return notStartable(project, getTask(db, id));
    });
    return next?.task ?? null;
  }

  /** Starts the project's next task, or says which limit holds it back. True once a start was tried. */
  function pull(project: ProjectDto): boolean {
    const { day, start, end } = dayOf(deps.clock.now());
    const pulled = countPulledTasks(db, project.id, start.toISOString(), end.toISOString());
    const spent = pulled >= project.autoStartPerDay;
    deps.cards.close(project, spent ? day : null);
    if (spent && deps.cards.raised(project, day)) return false;
    if (!canTake(project, countLanes(db))) return false;
    const task = nextTask(project);
    if (task === null) return false;
    if (spent) {
      deps.cards.raise(project, day, task.title);
      return false;
    }
    // Over the spend ceiling the run would only wait, so none is made: the ceiling's own card asks.
    if (deps.ceiling.reached(project.id) !== null) {
      deps.ceiling.raise(project.id, [{ title: task.title }]);
      return false;
    }
    const seen = tried.get(project.id) ?? new Set<TaskId>();
    tried.set(project.id, seen.add(task.id));
    try {
      deps.start(task);
    } catch (error) {
      // The task stays on the Board, where the builder can start it.
      deps.logger.warn(
        { taskId: task.id, err: error instanceof Error ? error.message : String(error) },
        'Auto-start could not start a task',
      );
    }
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
        deps.cards.close(project, null);
      }
      if (deps.held()) return;
      for (const project of projects) if (project.autoStart && pull(project)) return;
    },
  };
}
