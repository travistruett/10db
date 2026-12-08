import { WorkstreamState, type NextAction, type TaskId, type WorkstreamId } from '@10db/contracts';
import {
  activeClaimsOf,
  claimRequestsForTask,
  dependencyWaits,
  getProject,
  getTask,
  getWorkstreamRow,
  listWorkstreamPlaces,
  taskHasRunASession,
  workstreamsHoldingClaims,
  type DbReader,
  type WorkstreamPlace,
  type WorkstreamRow,
} from '@10db/db';
import { folderOwners, laneBranchOf } from '../delivery';
import { parkedClaims } from '../mcp';

/** Another task that works in the same folder and may yet commit or revert files the run's gate read. */
export interface ForeignOwner {
  readonly taskId: TaskId;
  readonly workstreamId: WorkstreamId;
  readonly title: string;
}

/**
 * What the run's held gate waits on: the files other tasks have yet to settle, empty when it waits on
 * something else (a fix task, a crash's timer). Null while its gate is not held.
 */
export type GateHoldOf = (id: WorkstreamId) => readonly string[] | null;

/** The states in which a run, or the builder who took it over, is writing or waits on a person. */
const WRITING: readonly WorkstreamState[] = [
  WorkstreamState.Starting,
  WorkstreamState.Running,
  WorkstreamState.WaitingHuman,
  WorkstreamState.Held,
  WorkstreamState.PausedLimit,
];

/**
 * What a queued run does next when it goes back to its own files: commit or fix them, or check them again.
 * Any other next action says so only for a task that has run a session, since a never-run one has them too.
 */
const BACK_TO_FILES: readonly NextAction['kind'][] = ['uncommitted', 'fix', 'merge', 'verify'];

/**
 * The task a shared folder's gate failure waits on: another run in the project's own folder that can still
 * settle its files and whose active claims cover a `foreign` path. Null when there is none, so nothing is
 * known to settle the files (unclaimed dirt, the task's start dirt, a run that has stopped for good) and
 * the failure counts as the run's.
 */
export function foreignOwner(
  db: DbReader,
  row: Pick<WorkstreamRow, 'projectId' | 'taskId'>,
  foreign: readonly string[],
  holdOf: GateHoldOf,
): ForeignOwner | null {
  const claimers = claimersOf(db, row.projectId, foreign);
  const owner = settlingRuns(db, row.projectId, claimers, holdOf, new Set([row.taskId]))[0];
  if (owner === undefined) return null;
  return {
    taskId: owner.taskId,
    workstreamId: owner.id,
    title: getTask(db, owner.taskId).title,
  };
}

/** The runs that claim one of the paths. A run in a batch's worktree edits other files, so none of these. */
function claimersOf(
  db: DbReader,
  projectId: WorkstreamRow['projectId'],
  paths: readonly string[],
): WorkstreamId[] {
  return [...new Set(folderOwners(db, projectId, paths).values())].filter((id) => id !== null);
}

/** Those of the claimers that can settle their files without any of the `waiting` tasks. */
function settlingRuns(
  db: DbReader,
  projectId: WorkstreamRow['projectId'],
  claimers: readonly WorkstreamId[],
  holdOf: GateHoldOf,
  waiting: ReadonlySet<TaskId>,
): WorkstreamPlace[] {
  return listWorkstreamPlaces(db, {
    projectId,
    ids: claimers,
    states: [...WRITING, WorkstreamState.Verifying, WorkstreamState.Queued],
  }).filter((w) => !waiting.has(w.taskId) && canSettle(db, w, holdOf, waiting));
}

/**
 * Whether the run can still commit or revert its files while the `waiting` tasks wait: it writes, it runs
 * its own gate, or it is queued to go back to them. A run whose gate is held on files can only when every
 * run that claims one of them can settle it without this one or a waiting task: one such file is enough to
 * hold it for as long as they wait. A file nobody claims depends on no one. A queued run can only when its
 * launch needs no claim that a waiting task or a held run keeps. Anything else would hold both for ever.
 *
 * A run restarted before it was parked on a prerequisite or a claim is queued with what it waits for. A
 * lane run's park takes its files out of the folder. A run with no lane branch keeps its claims and nothing
 * parks it, so its prerequisite or its asked claim may never come while the `waiting` tasks wait.
 */
function canSettle(
  db: DbReader,
  run: WorkstreamPlace,
  holdOf: GateHoldOf,
  waiting: ReadonlySet<TaskId>,
): boolean {
  const hold = holdOf(run.id);
  if (hold !== null) {
    // A hold on a fix task or a crash's timer names no file.
    if (hold.length === 0) return false;
    const further = new Set([...waiting, run.taskId]);
    const claimers = claimersOf(db, run.projectId, hold);
    return settlingRuns(db, run.projectId, claimers, holdOf, further).length === claimers.length;
  }
  if (run.state !== WorkstreamState.Queued) return true;
  const row = getWorkstreamRow(db, run.id);
  const onLane = laneBranchOf(row) !== null;
  if (!BACK_TO_FILES.includes(row.nextAction.kind)) {
    if (!taskHasRunASession(db, run.taskId)) return false;
    if (!onLane && dependencyWaits(db, run.taskId).length > 0) return false;
  }
  const needs = [
    ...claimRequestsForTask(getTask(db, run.taskId), getProject(db, run.projectId)),
    ...(onLane ? [] : parkedClaims(db, run.id)),
  ];
  const keeping = listWorkstreamPlaces(db, {
    projectId: run.projectId,
    ids: workstreamsHoldingClaims(db),
  }).filter((w) => w.id !== run.id && (waiting.has(w.taskId) || holdOf(w.id) !== null));
  const kept = [
    ...activeClaimsOf(
      db,
      keeping.map((w) => w.id),
    ).values(),
  ].flat();
  return !needs.some((n) => kept.some((c) => c.kind === n.kind && c.name === n.name));
}
