import type { ProjectViewDto, TaskId, WorkstreamSummaryDto } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useSelectedProject } from '../../shell/selected-project';
import { CancelRunModal } from './cancel-run-modal';
import { ProjectTaskDrawer } from './project-task-drawer';

/**
 * A task's drawer over a page that is not the Board, with the two ways into its project (Open Workbench and
 * Open on Board) and Cancel Run's confirm.
 */
export function TaskDrawerOverlay({
  project,
  taskId,
  onClose,
}: {
  readonly project: ProjectViewDto;
  readonly taskId: TaskId;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const { select } = useSelectedProject();
  // The run the builder is being asked to confirm cancelling, from the drawer.
  const [cancelling, setCancelling] = useState<WorkstreamSummaryDto | null>(null);
  return (
    <>
      <ProjectTaskDrawer
        key={taskId}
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
