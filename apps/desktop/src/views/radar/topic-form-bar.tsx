import { Button, Group, Text } from '@mantine/core';
import dayjs from 'dayjs';
import type { TopicForm } from './use-topic-form';

/** What the draft's bar says: the field's error, or when the draft last saved. */
function DraftStatus({
  form,
  createdAt,
}: {
  readonly form: TopicForm;
  readonly createdAt: string;
}) {
  if (form.error !== null)
    return (
      <Text size="xs" c="red" role="alert" truncate>
        {form.error}
      </Text>
    );
  const at = form.savedAt ?? dayjs(createdAt).toDate();
  return (
    <Text size="xs" c="dimmed" truncate style={{ flex: '0 1 auto', minWidth: 0 }}>
      {form.saving ? 'Saving…' : `Draft saved · ${dayjs(at).format('H:mm')}`}
    </Text>
  );
}

/**
 * A draft's bar at the foot of the form: Discard Draft, how the draft is saved, Run Once Now and Save Topic.
 * Every button is one size.
 */
export function DraftBar({
  form,
  createdAt,
  runError,
  saveError,
  running,
  saving,
  canRun,
  onDiscard,
  onRun,
  onSave,
}: {
  readonly form: TopicForm;
  readonly createdAt: string;
  readonly runError: string | null;
  readonly saveError: string | null;
  readonly running: boolean;
  readonly saving: boolean;
  readonly canRun: boolean;
  readonly onDiscard: () => void;
  readonly onRun: () => void;
  readonly onSave: () => void;
}) {
  const failure = runError ?? saveError;
  return (
    <Group justify="space-between" wrap="wrap" gap="xs">
      <Button
        variant="transparent"
        color="red"
        size="sm"
        px={0}
        style={{ flex: 'none' }}
        onClick={onDiscard}
      >
        Discard Draft
      </Button>
      <Text
        component="div"
        size="xs"
        style={{ flex: '1 1 140px', minWidth: 0, textAlign: 'right' }}
      >
        {failure === null ? (
          <DraftStatus form={form} createdAt={createdAt} />
        ) : (
          <Text size="xs" c="red" role="alert" truncate>
            {failure}
          </Text>
        )}
      </Text>
      <Group gap="sm" wrap="nowrap" style={{ flex: 'none', marginLeft: 'auto' }}>
        <Button
          variant="default"
          size="sm"
          style={{ flex: 'none' }}
          disabled={!canRun}
          loading={running}
          onClick={onRun}
        >
          Run Once Now
        </Button>
        <Button size="sm" style={{ flex: 'none' }} loading={saving} onClick={onSave}>
          Save Topic
        </Button>
      </Group>
    </Group>
  );
}

/** A saved topic's bar: only while something is unsaved. */
export function SavedBar({ form, saving }: { readonly form: TopicForm; readonly saving: boolean }) {
  const count = form.unsaved.length;
  if (count === 0) return null;
  return (
    <Group justify="flex-end" wrap="nowrap" gap="sm">
      {form.error === null ? (
        <Text
          size="xs"
          c="dimmed"
        >{`${String(count)} unsaved ${count === 1 ? 'change' : 'changes'}`}</Text>
      ) : (
        <Text size="xs" c="red" role="alert" truncate>
          {form.error}
        </Text>
      )}
      <Button variant="default" size="sm" onClick={form.reset}>
        Discard
      </Button>
      <Button
        size="sm"
        loading={saving}
        onClick={() => {
          if (form.check()) void form.saveAll();
        }}
      >
        Save Changes
      </Button>
    </Group>
  );
}
