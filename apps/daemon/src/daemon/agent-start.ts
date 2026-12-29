import {
  BoardStatus,
  DomainError,
  endedOnBranch,
  TaskStatus,
  WorkstreamState,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { getTask, getWorkstream, type DbReader } from '@10db/db';

/**
 * Refuses a start an agent asks for unless the task is Ready, held, or failed and started over (`fresh`), and
 * nothing it waits on is open. The builder's own Start takes any open task; an agent filing tasks must not jump
 * one past its dependencies. A start that queues behind them (`queueBehind`) also takes a Backlog task,
 * unless one of them was cancelled and so never finishes.
 */
export function refuseAgentStart(
  db: DbReader,
  taskId: TaskId,
  fresh: boolean,
  queueBehind = false,
): void {
  const task = getTask(db, taskId);
  const run =
    task.workstreamId !== null && task.status === TaskStatus.Open
      ? getWorkstream(db, task.workstreamId)
      : null;
  const parked = task.boardColumnId !== null;
  // A run held on its branch moves by its card alone.
  if (run !== null && endedOnBranch(run))
    throw new DomainError(
      'conflict',
      `Task ${task.title} is held on its branch: answer its card in the Inbox`,
    );
  const held = !parked && run?.state === WorkstreamState.Held;
  const startingOver = fresh && !parked && run?.state === WorkstreamState.Failed;
  if (held || startingOver) {
    // Blocked whatever it waits on, so its dependencies are checked here, before anything is abandoned.
    const waitingOn = task.dependsOn.map((id) => getTask(db, id)).filter(isUnfinished);
    if (waitingOn.length > 0)
      throw new DomainError(
        'conflict',
        `Task ${task.title} waits on ${waitingOn.map((dep) => dep.title).join(', ')}, so it can't be started`,
      );
    return;
  }
  if (task.boardStatus === BoardStatus.Ready) return;
  if (queueBehind && !parked && task.boardStatus === BoardStatus.Backlog) {
    const cancelled = task.dependsOn
      .map((id) => getTask(db, id))
      .filter((dep) => dep.status === TaskStatus.Cancelled);
    if (cancelled.length > 0)
      throw new DomainError(
        'conflict',
        `Task ${task.title} waits on ${cancelled.map((dep) => dep.title).join(', ')}, which was removed and won't finish by itself`,
      );
    return;
  }
  if (!parked && task.blocked?.startAgain === true)
    throw new DomainError(
      'conflict',
      `Task ${task.title}'s failed run has no batch to ship in, so it can't be retried: start it over (fresh)`,
    );
  // A parked task is Blocked too, whatever its run: say so rather than call it not ready.
  throw new DomainError(
    'conflict',
    parked && run?.state === WorkstreamState.Held
      ? `Task ${task.title} is parked and its run is held, so it can't be started until it is moved back to the Board`
      : `Task ${task.title} is ${task.boardStatus.replace('_', ' ')}, not ready, so it can't be started`,
  );
}

const isUnfinished = (dep: TaskDto): boolean =>
  dep.status !== TaskStatus.Done &&
  (dep.status === TaskStatus.Cancelled || dep.boardStatus !== BoardStatus.Done);
