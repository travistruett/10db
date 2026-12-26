import type { InboxItemDto, TaskId } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useWorkstream } from '../../daemon/queries';
import { CardLinkButton } from './card-actions';

/** Opens a task's drawer over the Inbox (`?task=`), so Back closes it and a reload keeps it. */
export function useViewTask(): (taskId: TaskId) => void {
  const navigate = useNavigate({ from: '/inbox' });
  return (taskId) => {
    void navigate({
      to: '/inbox',
      search: (prev) => ({ ...prev, task: taskId }),
      // The drawer opens over the card, which stays the page the phone shows.
      state: true,
    });
  };
}

/**
 * View Task for the bar of a card whose target names a run: the task of that run, live or over, in its drawer
 * over the Inbox, so the builder never leaves it. It shows from the card's own target at once, loading until the
 * run is read, so the bar keeps its shape; a run that can't be read has no task to open. The run is read on its
 * own, never from the list of every run. `shown` is false for a card outside the Inbox's content (framed),
 * which has no drawer to open.
 */
export function useViewTaskButton(
  item: InboxItemDto,
  shown: boolean,
  size: 'sm' | 'xs' = 'sm',
): ReactNode {
  const workstreamId = shown ? item.targets[0]?.workstreamId : undefined;
  const run = useWorkstream(workstreamId);
  const viewTask = useViewTask();
  if (workstreamId === undefined) return null;
  const taskId = run.data?.taskId ?? null;
  if (taskId === null && !run.isPending) return null;
  return (
    <CardLinkButton
      label="View Task"
      size={size}
      loading={taskId === null}
      onClick={() => {
        if (taskId !== null) viewTask(taskId);
      }}
    />
  );
}
