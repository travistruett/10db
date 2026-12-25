import type { ProjectId, ShapeProposalDto, TaskDto } from '@10db/contracts';
import { useNamedReach, useTasks, useWorkstreams } from '../../../daemon/queries';
import { taskLiveWord, type LiveWord } from './live-state';

/** What an accepted goal or task row says about its tasks now, from the caches the Board reads. */
export function useLiveWords(
  row: ShapeProposalDto,
  projectId: ProjectId | null,
): {
  readonly words: readonly LiveWord[];
  readonly tasks: readonly (TaskDto | undefined)[];
} | null {
  // A task finished long ago is in no default list: it is named, so it still reads as done and not as removed.
  const reach = useNamedReach(projectId, row.converted === null ? [] : row.converted.taskIds);
  const tasks = useTasks(projectId, reach);
  const workstreams = useWorkstreams({ active: false }, reach);
  if ((row.kind !== 'goal' && row.kind !== 'task') || row.converted === null) return null;
  const byId = new Map((tasks.data ?? []).map((t) => [t.id, t]));
  const runs = new Map((workstreams.data ?? []).map((w) => [w.id, w]));
  // An accepted task with no task left went with its goal (Remove Draft Goal drops the links of the
  // goal's tasks, additions included), so it reads as removed.
  const ids =
    row.kind === 'task' && row.converted.taskIds.length === 0 ? [undefined] : row.converted.taskIds;
  const found = ids.map((id) => (id === undefined ? undefined : byId.get(id)));
  // A task missing from a list still loading, failed or holding an earlier reach is not known to be removed.
  const read = tasks.isSuccess && !tasks.isPlaceholderData;
  if (!read && ids.some((id, i) => id !== undefined && found[i] === undefined)) return null;
  const words = found.map((task) =>
    taskLiveWord(task, task?.workstreamId == null ? undefined : runs.get(task.workstreamId)),
  );
  return { words, tasks: found };
}
