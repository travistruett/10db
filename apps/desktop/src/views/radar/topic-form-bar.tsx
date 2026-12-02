import { Button, Group, Text, Tooltip } from '@mantine/core';
import dayjs from 'dayjs';
import { TopicStep } from './topic-steps';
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
 * A draft's bar at the foot of the wizard: Discard Draft, how the draft is saved, then the way on. Back and Next
 * walk the steps; the last step has Run Once Now and Save Topic. One button is filled at a time.
 */
export function DraftBar({
  form,
  createdAt,
  step,
  nextProblem,
  runError,
  saveError,
  running,
  saving,
  canRun,
  onDiscard,
  onBack,
  onNext,
  onRun,
  onSave,
}: {
  readonly form: TopicForm;
  readonly createdAt: string;
  readonly step: TopicStep;
  /** Why Next cannot be pressed yet; null when it can. */
  readonly nextProblem: string | null;
  readonly runError: string | null;
  readonly saveError: string | null;
  readonly running: boolean;
  readonly saving: boolean;
  readonly canRun: boolean;
  readonly onDiscard: () => void;
  readonly onBack: () => void;
  readonly onNext: () => void;
  readonly onRun: () => void;
  readonly onSave: () => void;
}) {
  const failure = runError ?? saveError;
  return (
    <Group justify="space-between" wrap="wrap" gap="xs">
      <Button variant="subtle" color="gray" size="sm" style={{ flex: 'none' }} onClick={onDiscard}>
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
        {step === TopicStep.Topic ? null : (
          <Button variant="default" size="sm" style={{ flex: 'none' }} onClick={onBack}>
            Back
          </Button>
        )}
        {step === TopicStep.Review ? (
          <>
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
          </>
        ) : (
          <Tooltip label={nextProblem} disabled={nextProblem === null} withArrow>
            <span>
              <Button
                size="sm"
                style={{ flex: 'none' }}
                disabled={nextProblem !== null}
                onClick={onNext}
              >
                Next
              </Button>
            </span>
          </Tooltip>
        )}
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
      <Button variant="subtle" color="gray" size="sm" onClick={form.reset}>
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
