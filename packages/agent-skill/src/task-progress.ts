import { TaskDto } from '@10db/contracts';
import type { z } from 'zod';
import type { CommandDeps } from './commands';
import { AppUnreachableError, TendbError } from './errors';
import { parkedOf } from './parked';

const UNREADABLE = 'The 10db app answered this task in a form this skill does not read.';

/** All that progress reads of a task. Nothing else in the answer, a blocked message included, gets past it. */
const ProgressView = TaskDto.pick({
  id: true,
  projectId: true,
  status: true,
  boardStatus: true,
  workstreamId: true,
  dependsOn: true,
  unmetDependencies: true,
  // An answer may name no column, which reads as unknown rather than as none.
}).extend({ boardColumnId: TaskDto.shape.boardColumnId.optional() });

/** Fixed words for each way the read can fail: a server's body or message is never shown. */
function refusalOf(e: TendbError, id: string): TendbError {
  if (e instanceof AppUnreachableError) return e;
  switch (e.status) {
    case 401:
      return new TendbError('10db refused the token (401). Restart the app or rerun.', 401);
    case 404:
      return new TendbError(`No task ${id}. Run context to list the open ones.`, 404);
    case 409:
      return new TendbError(
        "This 10db-task skill isn't the one this 10db app ships. Restart 10db to update it.",
        409,
      );
    case null:
      return new TendbError(UNREADABLE);
    default:
      return new TendbError('The 10db app could not answer the task read.', e.status);
  }
}

/** The fields of one task that `view` names, from an answer for that task; every refusal is fixed words. */
export async function readOwnTask<View extends { id: string }>(
  id: string,
  deps: CommandDeps,
  view: z.ZodType<View>,
): Promise<View> {
  let raw: unknown;
  try {
    raw = await deps.api('GET', `/tasks/${id}`);
  } catch (e) {
    if (e instanceof TendbError) throw refusalOf(e, id);
    throw e;
  }
  const task = view.safeParse(raw);
  if (!task.success || task.data.id !== id) throw new TendbError(UNREADABLE);
  return task.data;
}

/**
 * Prints why one task waits and which run is its latest, as JSON: IDs, the daemon's states and its hold for
 * each unmet dependency. It reads only, and never prints a title or any other text of a task.
 */
export async function printTaskProgress(id: string, deps: CommandDeps): Promise<void> {
  const task = await readOwnTask(id, deps, ProgressView);
  const { projectId, workstreamId, status, boardStatus, dependsOn, unmetDependencies } = task;
  deps.out(
    JSON.stringify(
      {
        format: 1,
        taskId: task.id,
        projectId,
        workstreamId,
        status,
        boardStatus,
        parked: parkedOf(task),
        dependsOn,
        unmetDependencies: (unmetDependencies ?? []).map(({ taskId, hold }) => ({ taskId, hold })),
      },
      null,
      2,
    ),
  );
}
