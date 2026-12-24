import { TaskStatus, type TaskDto, type TaskId } from '@10db/contracts';
import { Button, Modal, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useTasks } from '../../daemon/queries';
import { ModalActions } from '../../shell/modal-actions';

export type WaitingTask = Pick<TaskDto, 'id' | 'title'>;

/** The open tasks among `tasks` that wait on `taskId`; the daemon refuses to retire it while any do. */
export function waitingOn(
  tasks: Iterable<Pick<TaskDto, 'id' | 'title' | 'status' | 'dependsOn'>>,
  taskId: TaskId,
): WaitingTask[] {
  const waiting: WaitingTask[] = [];
  for (const t of tasks) {
    if (t.status === TaskStatus.Open && t.dependsOn.includes(taskId)) {
      waiting.push({ id: t.id, title: t.title });
    }
  }
  return waiting;
}

/** For a view that holds no task list: the project's loaded tasks that wait on `task`. */
export function useWaitingOn(task: Pick<TaskDto, 'id' | 'projectId'>): WaitingTask[] {
  const tasks = useTasks(task.projectId);
  return waitingOn(tasks.data ?? [], task.id);
}

/** The first three titles, then "and N more". */
function namesOf(waiting: readonly WaitingTask[]): string {
  const shown = waiting.slice(0, 3).map((t) => t.title);
  const rest = waiting.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} and ${String(rest)} more` : shown.join(', ');
}

export interface ReleaseDependentsModalProps {
  readonly verb: 'Close' | 'Remove';
  /** A remove that also discards the work the task saved; the confirm says so. */
  readonly savedWork?: boolean;
  /** The tasks that wait on the one being retired, none if only saved work asks; null while the confirm is closed. */
  readonly waiting: readonly WaitingTask[] | null;
  readonly pending: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

/**
 * The confirm before a task that open tasks wait on is closed or removed and they are released, or
 * before a remove discards the work the task saved (or both).
 */
export function ReleaseDependentsModal({
  verb,
  savedWork = false,
  waiting,
  pending,
  onConfirm,
  onClose,
}: ReleaseDependentsModalProps) {
  // The last open confirm's words stay while the dialog fades out, so its button never reads "0 Tasks".
  const key = waiting ? `${verb}:${String(savedWork)}:${waiting.map((t) => t.id).join(',')}` : null;
  const [last, setLast] = useState({ key, verb, savedWork, waiting: waiting ?? [] });
  if (key !== null && waiting !== null && key !== last.key)
    setLast({ key, verb, savedWork, waiting });
  const shown = waiting === null ? last : { verb, savedWork, waiting };
  const count = shown.waiting.length;
  return (
    <Modal
      opened={waiting !== null}
      onClose={onClose}
      title={shown.savedWork ? 'Remove Task' : 'Tasks Wait on This One'}
      centered
      size="md"
    >
      <Stack>
        {shown.savedWork ? (
          <Text size="sm">
            This task has saved work from an earlier run. Remove discards it. This can't be undone.
          </Text>
        ) : null}
        {count > 0 ? (
          <>
            <Text size="sm">{`Waiting: ${namesOf(shown.waiting)}.`}</Text>
            <Text size="sm">
              They stop waiting on this task. They start by themselves if they were waiting to run.
            </Text>
          </>
        ) : null}
        <ModalActions>
          <Button variant="default" onClick={onClose}>
            Keep Task
          </Button>
          <Button color="red" loading={pending} onClick={onConfirm}>
            {count === 0
              ? 'Discard Work and Remove'
              : `${shown.verb} and Release ${String(count)} ${count === 1 ? 'Task' : 'Tasks'}`}
          </Button>
        </ModalActions>
      </Stack>
    </Modal>
  );
}
