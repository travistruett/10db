import { TaskStatus, type TaskDto } from '@10db/contracts';
import { Stack, Switch, Text } from '@mantine/core';
import { usePatchTask } from '../../daemon/queries';

/**
 * The builder's ask to check a task themselves, saved at once. Agents check it either way, and nothing waits on the
 * builder: its criteria go on their QA checklist when it lands, or now when it has.
 */
export function BuilderChecksSwitch({ task }: { readonly task: TaskDto }) {
  const patch = usePatchTask();
  if (task.status === TaskStatus.Cancelled) return null;
  // The switch shows the ask at once; a refusal puts it back and says why.
  const on = patch.isPending
    ? (patch.variables.patch.builderChecks ?? task.builderChecks)
    : task.builderChecks;
  return (
    <Stack gap={4}>
      <Switch
        size="sm"
        label="Have Me Check This"
        description={
          on
            ? `Goes on your QA checklist${task.status === TaskStatus.Done ? '' : ' once it lands'}. Nothing waits for you.`
            : 'Agents check it. You get only what they can’t.'
        }
        checked={on}
        disabled={patch.isPending}
        onChange={(event) => {
          patch.mutate({ taskId: task.id, patch: { builderChecks: event.currentTarget.checked } });
        }}
      />
      {patch.isError ? (
        <Text size="sm" c="red" role="alert">
          {`Couldn't save: ${patch.error.message}`}
        </Text>
      ) : null}
    </Stack>
  );
}
