import type { GoalId, ProjectId, QaChecklistItemDto, QaChecklistItemId } from '@10db/contracts';
import { Alert, Anchor, Checkbox, Collapse, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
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
 * What no agent could check, and what the builder asked to, each as a checkbox with why it is theirs and the task it
 * came from. Ticking one is the builder's own mark: nothing waits on it. A step ticked here stays in its place, ticked, until the list is next
 * opened; the ones done before sit behind a fold. Nothing is drawn while there are none.
 */
export function QaChecklist({ projectId, goalId }: QaChecklistProps) {
  const checklist = useQaChecklist(projectId, goalId);
  const tick = useSetQaChecklistItemDone();
  const [doneOpen, { toggle }] = useDisclosure(false);
  const [tickedHere, setTickedHere] = useState<ReadonlySet<QaChecklistItemId>>(new Set());
  const items = checklist.data ?? [];
  if (items.length === 0) return null;
  const inPlace = (item: QaChecklistItemDto) => item.doneAt === null || tickedHere.has(item.id);
  // The daemon lists done steps last, which would move a step the moment it is ticked. IDs sort by age.
  const open = items.filter(inPlace).sort((a, b) => (a.id < b.id ? -1 : 1));
  const done = items.filter((item) => !inPlace(item));
  const row = (item: QaChecklistItemDto) => (
    <Stack key={item.id} gap={2}>
      <Checkbox
        size="xs"
        label={item.step}
        {...(item.doneAt === null ? {} : { c: 'dimmed' })}
        checked={item.doneAt !== null}
        disabled={tick.isPending}
        onChange={(event) => {
          setTickedHere((ids) => new Set([...ids, item.id]));
          tick.mutate({ id: item.id, done: event.currentTarget.checked });
        }}
      />
      {item.note === null ? null : (
        <Text size="xs" c="dimmed" pl={28} style={{ overflowWrap: 'anywhere' }}>
          {item.note}
        </Text>
      )}
      <Text size="xs" c="dimmed" pl={28} lineClamp={1}>
        <Anchor
          renderRoot={(props) => <Link {...props} to="." search={drawerSearch(item)} />}
          size="xs"
          c="dimmed"
          underline="always"
        >
          {item.taskTitle}
        </Anchor>
      </Text>
    </Stack>
  );
  return (
    <Stack gap="sm">
      <Text size="xs" c="dimmed">
        What agents couldn't check, and what you asked to. Nothing waits on a tick.
      </Text>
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
