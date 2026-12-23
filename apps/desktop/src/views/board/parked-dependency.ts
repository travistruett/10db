import { TaskStatus, type TaskDto, type TaskId } from '@10db/contracts';

/**
 * The title of the first unfinished dependency that sits in a human column, if any: a task started while one
 * does would stay queued for ever.
 */
export function parkedDependencyOf(
  task: Pick<TaskDto, 'dependsOn'>,
  peers: ReadonlyMap<TaskId, Pick<TaskDto, 'title' | 'status' | 'boardColumnId'>>,
): string | null {
  for (const id of task.dependsOn) {
    const peer = peers.get(id);
    if (peer?.status === TaskStatus.Open && peer.boardColumnId !== null) return peer.title;
  }
  return null;
}
