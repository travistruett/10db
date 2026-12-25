import type { TaskId } from '@10db/contracts';
import { useTask } from '../../daemon/queries';
import { useSelectedProject } from '../../shell/selected-project';
import { TaskDrawerOverlay } from '../board/task-drawer-overlay';

/**
 * A task's drawer over a report: the task's own project is read from the task, since a finding's task can
 * be in any project the run read.
 */
export function RadarTaskDrawer({
  taskId,
  onClose,
}: {
  readonly taskId: TaskId;
  readonly onClose: () => void;
}) {
  const task = useTask(taskId).data;
  const { projects } = useSelectedProject();
  const project = (projects.data ?? []).find((p) => p.id === task?.projectId);
  if (project === undefined) return null;
  return <TaskDrawerOverlay project={project} taskId={taskId} onClose={onClose} />;
}
