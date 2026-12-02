import type { GoalId, ProjectId, QaChecklistItemDto } from '@10db/contracts';
import { Alert, Anchor, Checkbox, Collapse, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { Link } from '@tanstack/react-router';
import { useQaChecklist, useSetQaChecklistItemDone } from '../../daemon/qa-checklist-queries';

export interface QaChecklistProps {
  readonly projectId: ProjectId;
  /** A goal's steps, or with null the project's steps in no goal. */
  readonly goalId: GoalId | null;
}

/** A task's link: its drawer over the page the list is on, with the page's own search kept. */
function drawerSearch(item: QaChecklistItemDto) {
  return <T extends object>(prev: T) => ({ ...prev, task: item.taskId });
}

/**
 * The steps only the builder can try, each as a checkbox with the task it came from. Ticking one is the
 * builder's own mark: nothing waits on it. Done steps sit behind a fold. Nothing is drawn while there are none.
 */
export function QaChecklist({ projectId, goalId }: QaChecklistProps) {
  const checklist = useQaChecklist(projectId, goalId);
  const tick = useSetQaChecklistItemDone();
  const [doneOpen, { toggle }] = useDisclosure(false);
  const items = checklist.data ?? [];
  if (items.length === 0) return null;
  const open = items.filter((item) => item.doneAt === null);
  const done = items.filter((item) => item.doneAt !== null);
  const row = (item: QaChecklistItemDto) => (
    <Stack key={item.id} gap={2}>
      <Checkbox
        size="xs"
        label={item.step}
        checked={item.doneAt !== null}
        disabled={tick.isPending}
        onChange={(event) => {
          tick.mutate({ id: item.id, done: event.currentTarget.checked });
        }}
      />
      <Text size="xs" c="dimmed" pl={26} lineClamp={1}>
        <Anchor
          renderRoot={(props) => <Link {...props} to="." search={drawerSearch(item)} />}
          size="xs"
          c="dimmed"
        >
          {item.taskTitle}
        </Anchor>
      </Text>
    </Stack>
  );
  return (
    <Stack gap="sm">
      {tick.isError ? (
        <Alert color="red" title="Couldn't save that">
          {tick.error.message}
        </Alert>
      ) : null}
      {open.length === 0 ? (
        <Text size="sm" c="dimmed">
          Every step is ticked.
        </Text>
      ) : (
        <Stack gap="sm">{open.map(row)}</Stack>
      )}
      {done.length === 0 ? null : (
        <Stack gap="xs">
          <Anchor
            component="button"
            size="xs"
            style={{ alignSelf: 'flex-start' }}
            aria-expanded={doneOpen}
            onClick={toggle}
          >
            {`Done (${String(done.length)})`}
          </Anchor>
          <Collapse expanded={doneOpen}>
            <Stack gap="sm">{done.map(row)}</Stack>
          </Collapse>
        </Stack>
      )}
    </Stack>
  );
}
