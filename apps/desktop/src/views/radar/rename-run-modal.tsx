import { REPORT_NAME_MAX, type ResearchRunDto } from '@10db/contracts';
import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import { useRenameRun } from '../../daemon/radar-queries';

/** A report's name, edited in a small modal; the builder's name replaces the one the run filed. */
export function RenameRunModal({
  run,
  current,
  onClose,
}: {
  readonly run: ResearchRunDto;
  /** The name shown now, which the field starts with. */
  readonly current: string;
  readonly onClose: () => void;
}) {
  const rename = useRenameRun(run.id);
  const [name, setName] = useState(current);
  const trimmed = name.trim();
  const submit = (): void => {
    if (trimmed === '' || rename.isPending) return;
    if (trimmed === current) {
      onClose();
      return;
    }
    rename.mutate(trimmed, { onSuccess: onClose });
  };
  return (
    <Modal opened onClose={onClose} title="Rename Report" centered size="sm">
      <Stack gap="md">
        <TextInput
          aria-label="Report name"
          data-autofocus
          maxLength={REPORT_NAME_MAX}
          value={name}
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
        />
        <Group justify="flex-end" gap="sm">
          {rename.isError ? (
            <Text size="xs" c="red" style={{ flex: 1 }} role="alert">
              {rename.error.message}
            </Text>
          ) : null}
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={trimmed === ''} loading={rename.isPending} onClick={submit}>
            Save
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
