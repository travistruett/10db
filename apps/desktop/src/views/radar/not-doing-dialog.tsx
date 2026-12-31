import type { FindingNotDoingBody } from '@10db/contracts';
import { Button, Stack, Text } from '@mantine/core';
import { useId, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { FormModal } from '../../shell/form-modal';
import { DictatedTextInput, DictatedTextarea } from '../../conversation/dictated-field';

/**
 * Not Now: the reason the next run reads before raising the finding again, and when to raise it
 * anyway. Mounted when the builder opens it, so it always starts empty.
 */
/** ⌘↵ in a field saves, as it does in every composer. */
function saveOnCommandEnter(event: KeyboardEvent<HTMLElement>, pending: boolean): void {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    if (pending) return;
    if (
      event.currentTarget instanceof HTMLTextAreaElement ||
      event.currentTarget instanceof HTMLInputElement
    )
      event.currentTarget.form?.requestSubmit();
  }
}

export function NotDoingDialog({
  title,
  scopeLine,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  readonly title: string;
  /** "Saved as a decision for acme-web." */
  readonly scopeLine: string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (body: FindingNotDoingBody) => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const [reason, setReason] = useState('');
  const [reopenWhen, setReopenWhen] = useState('');
  const [empty, setEmpty] = useState(false);
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (reason.trim() === '') {
      setEmpty(true);
      return;
    }
    onSubmit({
      reason: reason.trim(),
      ...(reopenWhen.trim() === '' ? {} : { reopenWhen: reopenWhen.trim() }),
    });
  };
  return (
    <FormModal
      opened
      onClose={onClose}
      title="Not Now"
      size="md"
      error={error}
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            Save Decision
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit}>
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {title}
          </Text>
          <DictatedTextarea
            label="Reason"
            data-autofocus
            autosize
            minRows={2}
            placeholder="Why not, in a line. Radar reads this before raising it again."
            value={reason}
            error={empty && reason.trim() === '' ? 'Say why, so the next run knows.' : undefined}
            onChange={(event) => {
              setReason(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              saveOnCommandEnter(event, pending);
            }}
          />
          <DictatedTextInput
            label="Raise it again when"
            placeholder="Optional. A version, a date, or a change in your setup"
            value={reopenWhen}
            onChange={(event) => {
              setReopenWhen(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              saveOnCommandEnter(event, pending);
            }}
          />
          <Text size="xs" c="dimmed">
            {scopeLine}
          </Text>
        </Stack>
      </form>
    </FormModal>
  );
}
