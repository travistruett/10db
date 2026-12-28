import { RestoreOutcome } from '@10db/contracts';
import { Button, Modal, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useRestoreData } from '../../daemon/data-transfer-queries';
import { useDaemonStatus } from '../../daemon/provider';
import { PickPathButton } from './pick-path-button';
import { noteRestoreRestart } from './reload-after-restore';
import { ModalActions } from '../../shell/modal-actions';

const OUTCOME_LINE: Record<Exclude<RestoreOutcome, 'needs_confirmation'>, string> = {
  [RestoreOutcome.Restarting]: '10db is restarting into the restored data.',
  [RestoreOutcome.RestartNeeded]: 'The restore is ready. Quit 10db and open it again to finish.',
};

/** One restore: the file picked, and what the daemon answered. */
export function useRestoreFlow() {
  const restore = useRestoreData();
  const status = useDaemonStatus();
  const [file, setFile] = useState<string | null>(null);
  const send = (picked: string, replace: boolean): void => {
    setFile(picked);
    restore.mutate(
      { file: picked, ...(replace ? { replace } : {}) },
      {
        onSuccess: ({ outcome }) => {
          if (outcome === RestoreOutcome.Restarting && status.kind === 'connected')
            noteRestoreRestart(status.startedAt);
        },
      },
    );
  };
  return { restore, file, send };
}

type RestoreFlow = ReturnType<typeof useRestoreFlow>;

export function RestoreButton({ flow }: { readonly flow: RestoreFlow }) {
  return (
    <PickPathButton
      kind="file"
      label="Restore From Export"
      title="Choose a 10db export"
      submitLabel="Restore"
      loading={flow.restore.isPending}
      onPick={(picked) => {
        flow.send(picked, false);
      }}
    />
  );
}

/** What the restore answered, and the question it asks before replacing data. */
export function RestoreReport({ flow }: { readonly flow: RestoreFlow }) {
  const { restore, file, send } = flow;
  if (restore.isError)
    return (
      <Text size="xs" c="red" role="alert">
        {restore.error.message}
      </Text>
    );
  const outcome = restore.data?.outcome;
  if (outcome === undefined) return null;
  if (outcome !== RestoreOutcome.NeedsConfirmation)
    return (
      <Text size="xs" role="status">
        {OUTCOME_LINE[outcome]}
      </Text>
    );
  return (
    <Modal opened onClose={restore.reset} title="Replace Everything in 10db?">
      <Stack gap="md">
        <Text size="sm">
          Every project, board and task in 10db on this Mac is replaced by what is in {file}.
        </Text>
        <Text size="sm">
          A copy of what is here now is kept in 10db's backups folder. Running work stops.
        </Text>
        <ModalActions>
          <Button variant="default" onClick={restore.reset}>
            Cancel
          </Button>
          <Button
            color="red"
            onClick={() => {
              if (file !== null) send(file, true);
            }}
          >
            Replace
          </Button>
        </ModalActions>
      </Stack>
    </Modal>
  );
}
