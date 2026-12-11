import {
  Delivery,
  NotFoundError,
  OPEN_PASS_STATES,
  passHoldsTasks,
  WorkstreamState,
  type AccountId,
  type BatchDto,
  type BatchId,
  type PassDto,
  type ProjectDto,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  activeClaimLookup,
  claimConflictIn,
  dependencyWaits,
  getClaimHolderRun,
  listActiveProjects,
  listLivePasses,
  mergeWaitBatchIds,
  readQueuedRuns,
  type AccountRow,
  type ClaimAsk,
  type ClaimHolderLookup,
  type ClaimHolderRun,
  type DbReader,
  type DependencyWait,
  type QueuedTask,
  type WorkstreamRow,
} from '@10db/db';
import { ownedScopeOf, type VerifierCapabilities } from '../acceptance';
import { copySlots, mergeBlockers, type CopySlots } from '../delivery';
import { openFailedCardTitle, prerequisiteHasCard } from '../inbox';
import { parksReader, queuingPairsReader, type ClaimPark } from '../mcp';
import { startWait } from '../runner';

type DeadlockPairs = ReturnType<ReturnType<typeof queuingPairsReader>>;

/** An open pass and the active project it belongs to. */
export interface OpenPass {
  readonly pass: PassDto;
  readonly project: ProjectDto;
}

/**
 * What one scheduler tick reads about the queued runs: the runs with their tasks, projects, accounts and
 * batches read once, and the rest (dependencies, claims, claim holders, deadlock records, passes) read
 * the first time a check asks and kept for the tick. A tick therefore reads the same number of rows
 * whether two runs wait or two hundred. Reads go stale only as the tick itself writes: `launched` says so.
 */
export interface TickReads {
  /** The queued runs, oldest first. */
  readonly runs: readonly WorkstreamRow[];
  task(id: TaskId): QueuedTask;
  project(id: ProjectId): ProjectDto;
  account(id: AccountId): AccountRow;
  /** The batch a run works in, or null for a run with none. */
  batch(id: BatchId | null): BatchDto | null;
  /** The pass that still holds the task as a pass task, if any. */
  passOf(task: QueuedTask): PassDto | undefined;
  /** Each active project's open, closing or abandoning pass. */
  openPasses(): readonly OpenPass[];
  /** Whether the run has had a session. */
  hasSession(id: WorkstreamId): boolean;
  /** When the run may start again after sessions that failed before their first prompt; null when it waits for nothing. */
  startsAfter(id: WorkstreamId): Date | null;
  /** What the task's dependencies still wait for; empty for a task with none, which reads nothing. */
  dependencyWaits(taskId: TaskId): readonly DependencyWait[];
  /** What a batch held for a merge waits for; empty for a batch that is not held. */
  mergeWaits(batchId: BatchId | null): readonly DependencyWait[];
  /** Whether an open card speaks for what waits on the prerequisite (its failure card, or its own). */
  carded(projectId: ProjectId, prerequisiteId: TaskId): boolean;
  /** Who takes the project's Most Tasks at Once among its local copies. */
  copySlots(projectId: ProjectId): CopySlots;
  /** The first claim of `ask` another run holds; a holder `ignoring` answers true for does not count. */
  claimConflict(
    ask: ClaimAsk,
    ignoring?: (holder: WorkstreamId) => boolean,
  ): ReturnType<typeof claimConflictIn>;
  /** The run that holds a claim, with its task's title. */
  holder(id: WorkstreamId): ClaimHolderRun;
  /** The title of the open failed card of a failed claim holder's task, or null when none is open. */
  holderCard(projectId: ProjectId, holder: ClaimHolderRun): string | null;
  /** The deadlock records that queue this run behind another. */
  queuingPairs(id: WorkstreamId): DeadlockPairs;
  /** The claims the run was parked on, which its launch takes with its task's areas. */
  parks(id: WorkstreamId): readonly ClaimPark[];
  /**
   * What the project can do about a criterion, read once per tick: pull request checks, a ready judge. Null when
   * whether the judge is ready could not be told, so nothing about the marks is to change.
   */
  verifierCaps(projectId: ProjectId): VerifierCapabilities | null;
  /** A launch wrote runs, claims, deadlock records and parks: what was read of them is read again. */
  launched(): void;
}

function must<V>(found: V | undefined, kind: string, id: string): V {
  if (found === undefined) throw new NotFoundError(kind, id);
  return found;
}

export function createTickReads(
  db: DbReader,
  /** Whether the Decisions judge can be asked for the project; read by the tick before it launches. */
  judgeReady: (projectId: ProjectId) => boolean | null = () => false,
): TickReads {
  const read = readQueuedRuns(db);
  let claims: ClaimHolderLookup | null = null;
  let pairs: ReturnType<typeof queuingPairsReader> | null = null;
  let parked: ReturnType<typeof parksReader> | null = null;
  let live: PassDto[] | null = null;
  let active: ProjectDto[] | null = null;
  const holders = new Map<WorkstreamId, ClaimHolderRun>();
  const cards = new Map<TaskId, string | null>();
  const waits = new Map<TaskId, readonly DependencyWait[]>();
  const carded = new Map<TaskId, boolean>();
  let held: ReadonlySet<BatchId> | null = null;
  const blockers = new Map<BatchId, readonly DependencyWait[]>();
  const slots = new Map<ProjectId, CopySlots>();
  const startsAfter = new Map<WorkstreamId, Date | null>();
  const caps = new Map<ProjectId, VerifierCapabilities | null>();

  const livePasses = (): PassDto[] => (live ??= listLivePasses(db));

  return {
    runs: read.runs,
    task: (id) => must(read.tasks.get(id), 'task', id),
    project: (id) => must(read.projects.get(id), 'project', id),
    account: (id) => must(read.accounts.get(id), 'account', id),
    batch: (id) => (id === null ? null : must(read.batches.get(id), 'batch', id)),
    passOf(task) {
      if (task.passId === null) return undefined;
      const pass = must(read.passes.get(task.passId), 'pass', task.passId);
      return passHoldsTasks(pass.state) ? pass : undefined;
    },
    openPasses() {
      return (active ??= listActiveProjects(db)).flatMap((project) => {
        const pass = livePasses().find(
          (p) => p.projectId === project.id && OPEN_PASS_STATES.includes(p.state),
        );
        return pass ? [{ pass, project }] : [];
      });
    },
    hasSession: (id) => read.started.has(id),
    startsAfter(id) {
      // A run with no session has none to have failed; read the others' sessions once per tick.
      if (!read.started.has(id)) return null;
      if (!startsAfter.has(id)) startsAfter.set(id, startWait(db, id).until);
      return startsAfter.get(id) ?? null;
    },
    dependencyWaits(taskId) {
      if (!read.dependents.has(taskId)) return [];
      const known = waits.get(taskId) ?? dependencyWaits(db, taskId);
      waits.set(taskId, known);
      return known;
    },
    mergeWaits(batchId) {
      held ??= new Set(mergeWaitBatchIds(db));
      if (batchId === null || !held.has(batchId)) return [];
      const known = blockers.get(batchId) ?? mergeBlockers(db, batchId);
      blockers.set(batchId, known);
      return known;
    },
    carded(projectId, prerequisiteId) {
      const known =
        carded.get(prerequisiteId) ?? prerequisiteHasCard(db, projectId, prerequisiteId);
      carded.set(prerequisiteId, known);
      return known;
    },
    copySlots(projectId) {
      const known = slots.get(projectId) ?? copySlots(db, projectId);
      slots.set(projectId, known);
      return known;
    },
    claimConflict(ask, ignoring) {
      claims ??= activeClaimLookup(db);
      if (ignoring === undefined) return claimConflictIn(claims, ask);
      const lookup = claims;
      return claimConflictIn((scope, request) => {
        const held = lookup(scope, request);
        return held !== undefined && ignoring(held.workstreamId) ? undefined : held;
      }, ask);
    },
    holder(id) {
      const known = holders.get(id) ?? getClaimHolderRun(db, id);
      holders.set(id, known);
      return known;
    },
    holderCard(projectId, holder) {
      if (holder.state !== WorkstreamState.Failed) return null;
      if (!cards.has(holder.taskId))
        cards.set(holder.taskId, openFailedCardTitle(db, { projectId, taskId: holder.taskId }));
      return cards.get(holder.taskId) ?? null;
    },
    queuingPairs(id) {
      pairs ??= queuingPairsReader(db);
      return pairs(id);
    },
    parks(id) {
      parked ??= parksReader(db);
      return parked(id);
    },
    verifierCaps(projectId) {
      if (caps.has(projectId)) return caps.get(projectId) ?? null;
      const ready = judgeReady(projectId);
      const known =
        ready === null
          ? null
          : {
              pullRequestChecks:
                must(read.projects.get(projectId), 'project', projectId).delivery ===
                Delivery.PullRequest,
              judgeReady: ready,
              ownedScope: ownedScopeOf(db, projectId),
            };
      caps.set(projectId, known);
      return known;
    },
    launched() {
      slots.clear();
      claims = null;
      pairs = null;
      parked = null;
    },
  };
}
