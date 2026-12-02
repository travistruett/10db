import { Button, Group, Text, Tooltip } from '@mantine/core';
import { LAST_STEP, TopicStep } from './topic-steps';
import type { TopicForm } from './use-topic-form';

/** What the draft's bar says: the field's error, or when the draft last saved. */
/** Only a save that failed speaks: the draft saves as it is typed, so a saved draft says nothing. */
function DraftStatus({ form }: { readonly form: TopicForm }) {
  if (form.error === null) return null;
  return (
    <Text size="xs" c="red" role="alert" truncate>
      {form.error}
    </Text>
  );
}

/**
 * A draft's bar at the foot of the wizard: Discard Draft, a failed save if there is one, then the way on. Back
 * and Next walk the steps; the last step has Run Once Now and Save Topic. One button is filled at a time.
 */
export function DraftBar({
  form,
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
      <Button
        variant="subtle"
        color="gray"
        size="sm"
        // Its text lines up with the content's left edge; the hover fill reaches into the bar's padding.
        style={{ flex: 'none', marginLeft: 'calc(var(--button-padding-x) * -1)' }}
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
          <DraftStatus form={form} />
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
        {step === LAST_STEP ? (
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
