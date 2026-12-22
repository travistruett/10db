import {
  endedOnBranch,
  isTerminal,
  latestPerTask,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  copiesAtWorkOf,
  dependencyWaits,
  getTask,
  getWorkstreamRow,
  listWorkstreamPlaces,
  queuedCopiesOf,
  type DbReader,
  type WorkstreamPlace,
} from '@10db/db';
import { isStopDue } from '../team';

/** The run states a run only leaves to work, and it can't while its task has a dependency that is not done. */
const BLOCKABLE: ReadonlySet<WorkstreamState> = new Set([
  WorkstreamState.Queued,
  WorkstreamState.PausedLimit,
]);

/** A copy that takes one of the project's Most Tasks at Once. */
export interface CopyHolder {
  readonly title: string;
  readonly waitsForBuilder: boolean;
}

export interface CopySlots {
  /** The copies that count against Most Tasks at Once, one waiting on the builder leading. */
  readonly holders: readonly CopyHolder[];
  /** The tasks a copy at work waits on while no copy at work holds the slot it lends. */
  readonly owed: ReadonlySet<TaskId>;
}

/** The copy's runs, a cancelled one left out. */
function runsOf(db: DbReader, batch: BatchDto): WorkstreamPlace[] {
  return listWorkstreamPlaces(db, { batchId: batch.id }).filter(
    (run) => run.state !== WorkstreamState.Cancelled,
  );
}

/**
 * The tasks outside a copy that its unfinished runs wait on, followed through any task that has no
 * copy of its own; null while any of them can work, or none is unfinished.
 */
function awaitedBy(
  db: DbReader,
  runs: readonly WorkstreamPlace[],
  hasCopy: (id: TaskId) => boolean,
): ReadonlySet<TaskId> | null {
  const open = runs.filter((run) => !isTerminal(run.state));
  if (open.length === 0) return null;
  const stack: TaskId[] = [];
  for (const run of open) {
    const waits = BLOCKABLE.has(run.state) ? dependencyWaits(db, run.taskId) : [];
    if (waits.length === 0) return null;
    stack.push(...waits.map((wait) => wait.taskId));
  }
  const members = new Set(runs.map((run) => run.taskId));
  const awaited = new Set<TaskId>();
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (members.has(id) || awaited.has(id)) continue;
    awaited.add(id);
    if (!hasCopy(id)) stack.push(...dependencyWaits(db, id).map((wait) => wait.taskId));
  }
  return awaited;
}

/**
 * A copy whose every unfinished run ended holding only its branch has no session, lane or process at
 * work in it: its slot is free for another copy, and its worktree, branch and databases stay (nothing
 * tears the copy down), so the answer that requeues a run finds the copy as it was.
 */
function heldOnBranch(db: DbReader, runs: readonly WorkstreamPlace[]): boolean {
  const open = runs.filter((run) => !isTerminal(run.state));
  return (
    open.length > 0 &&
    open.every(
      (run) => run.state === WorkstreamState.Held && endedOnBranch(getWorkstreamRow(db, run.id)),
    )
  );
}

function holderOf(db: DbReader, batch: BatchDto, runs: readonly WorkstreamPlace[]): CopyHolder {
  const open = runs.filter((run) => !isTerminal(run.state));
  // A card on a run, a run set aside, or a failed copy with nothing left to run: the builder's move, unless 10db has
  // yet to decide about the failure.
  const onBuilder =
    open.find(
      (run) => run.state === WorkstreamState.WaitingHuman || run.state === WorkstreamState.Held,
    ) ??
    (open.length === 0
      ? latestPerTask(runs).find(
          (run) => run.state === WorkstreamState.Failed && !isStopDue(db, run.id),
        )
      : undefined);
  const named = onBuilder ?? open[0];
  return {
    title: named === undefined ? batch.title : getTask(db, named.taskId).title,
    waitsForBuilder: onBuilder !== undefined,
  };
}

/**
 * Who takes the project's Most Tasks at Once among its local copies. A copy at work whose every
 * unfinished run waits on a task outside it lends its slot to that task: once the task's copy is at
 * work the two count once, so a chain of waits counts once. Until then the task is `owed` a copy,
 * which is cut though the limit is filled. A copy waiting on the builder keeps its slot, unless every unfinished run in it ended holding
 * only its branch (`heldOnBranch`), which frees it until a run is requeued; no copy
 * takes more than one lender's, so the copies at work never pass the limit plus the lenders.
 */
export function copySlots(db: DbReader, projectId: ProjectId): CopySlots {
  const atWork = copiesAtWorkOf(db, projectId)
    .toReversed()
    .map((batch) => ({ batch, runs: runsOf(db, batch) }));
  const copyAtWork = new Map<TaskId, BatchId>(
    atWork.flatMap(({ batch, runs }) => runs.map((run) => [run.taskId, batch.id] as const)),
  );
  const inLine = new Set(
    queuedCopiesOf(db, projectId).flatMap((batch) => runsOf(db, batch).map((run) => run.taskId)),
  );
  const borrowers = new Set<BatchId>();
  const lent = new Set<BatchId>();
  const owed = new Set<TaskId>();
  for (const { batch, runs } of atWork) {
    const awaited = awaitedBy(db, runs, (id) => copyAtWork.has(id) || inLine.has(id));
    if (awaited === null) continue;
    const borrower = [...awaited]
      .map((id) => copyAtWork.get(id))
      .find((id) => id !== undefined && !borrowers.has(id));
    if (borrower === undefined) {
      for (const id of awaited) owed.add(id);
    } else {
      borrowers.add(borrower);
      lent.add(batch.id);
    }
  }
  const holders = atWork
    .filter(({ batch, runs }) => !lent.has(batch.id) && !heldOnBranch(db, runs))
    .map(({ batch, runs }) => holderOf(db, batch, runs))
    .toSorted((a, b) => Number(b.waitsForBuilder) - Number(a.waitsForBuilder));
  return { holders, owed };
}
