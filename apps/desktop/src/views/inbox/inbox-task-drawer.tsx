import type { TaskId } from '@10db/contracts';
import { useProjects, useTask, useTasksOfProjects } from '../../daemon/queries';
import { TaskDrawerOverlay } from '../board/task-drawer-overlay';

/**
 * The drawer View Task opens over the Inbox, as Factory opens it over its page: the link names the task alone,
 * so its project is found among every project's tasks. Draws nothing until the task is found.
 */
export function InboxTaskDrawer({
  taskId,
  onClose,
}: {
  readonly taskId: TaskId;
  readonly onClose: () => void;
}) {
  const projects = useProjects().data ?? [];
  const taskLists = useTasksOfProjects(projects.map((p) => p.id));
  const listed = taskLists.flatMap((q) => q.data ?? []).find((t) => t.id === taskId);
  // A task finished long ago is in no project's list: it is then read by its ID.
  const whole = useTask(
    listed === undefined && taskLists.every((q) => q.isSuccess) ? taskId : null,
  );
  const task = listed ?? whole.data;
  const project = task === undefined ? undefined : projects.find((p) => p.id === task.projectId);
  return task !== undefined && project !== undefined ? (
    <TaskDrawerOverlay project={project} taskId={task.id} onClose={onClose} />
  ) : null;
}
