import type { TaskId, WorkstreamSummaryDto } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTask } from '../../daemon/queries';
import { useSelectedProject } from '../../shell/selected-project';
import { CancelRunModal } from '../board/cancel-run-modal';
import { ProjectTaskDrawer } from '../board/project-task-drawer';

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
  const { projects, select } = useSelectedProject();
  const navigate = useNavigate();
  const [cancelling, setCancelling] = useState<WorkstreamSummaryDto | null>(null);
  const project = (projects.data ?? []).find((p) => p.id === task?.projectId);
  if (project === undefined) return null;
  return (
    <>
      <ProjectTaskDrawer
        project={project}
        taskId={taskId}
        onCancelRun={setCancelling}
        onOpenWorkbench={() => {
          select(project.id);
          void navigate({ to: '/workbench' });
        }}
        onOpenBoard={() => {
          select(project.id);
          void navigate({ to: '/board', search: { task: taskId } });
        }}
        onClose={onClose}
      />
      <CancelRunModal
        run={cancelling}
        onClose={() => {
          setCancelling(null);
        }}
      />
    </>
  );
}
