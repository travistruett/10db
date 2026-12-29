import { TaskDoneInput, type TaskDto } from '@10db/contracts';
import { Alert, Button, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useState, type SyntheticEvent } from 'react';
import { useMarkTaskDone } from '../../daemon/queries';
import { ModalActions } from '../../shell/modal-actions';

/** Asks which merged pull request did the task, then marks it done. Mounted afresh each time it opens. */
export function MarkDoneModal({
  task,
  running,
  onClose,
}: {
  readonly task: TaskDto;
  /** The task has a run, which marking it done stops. */
  readonly running: boolean;
  readonly onClose: () => void;
}) {
  const mark = useMarkTaskDone();
  const [typed, setTyped] = useState(task.maybeDoneBy?.url ?? '');
  const input = TaskDoneInput.safeParse({ prUrl: typed.trim() });
  return (
    <Modal opened onClose={onClose} title="Mark Done" centered>
      <Stack
        component="form"
        onSubmit={(event: SyntheticEvent) => {
          event.preventDefault();
          if (input.success)
            mark.mutate({ taskId: task.id, prUrl: input.data.prUrl }, { onSuccess: onClose });
        }}
      >
        <Text size="sm">
          {`For work that merged in a pull request 10db didn't open. Tasks waiting on this one can start.${
            running ? ' Its run stops.' : ''
          }`}
        </Text>
        {mark.error ? (
          <Alert color="red" title="Not Marked Done">
            {mark.error.message}
          </Alert>
        ) : null}
        <TextInput
          label="Pull Request URL"
          placeholder="https://github.com/owner/repo/pull/123"
          value={typed}
          onChange={(event) => {
            setTyped(event.currentTarget.value);
          }}
          autoComplete="off"
          spellCheck={false}
          data-autofocus
        />
        <ModalActions>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mark.isPending} disabled={!input.success}>
            Mark Done
          </Button>
        </ModalActions>
      </Stack>
    </Modal>
  );
}
