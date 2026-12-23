import type { TaskId } from '@10db/contracts';
import { Button, Text } from '@mantine/core';
import { useState } from 'react';
import { useDiscardKeptWork } from '../../daemon/pass-queries';
import { FormModal } from '../../shell/form-modal';
import { BriefRow } from './brief-row';

/**
 * The task drawer's word on work the task saved from an earlier run (a cancelled or parked lane, or a
 * Workbench take-out), which its next start puts back, and Discard Saved Work to drop it after a confirm.
 */
export function KeptWork({ taskId }: { readonly taskId: TaskId }) {
  const [confirming, setConfirming] = useState(false);
  const discard = useDiscardKeptWork(taskId);
  const close = () => {
    setConfirming(false);
    discard.reset();
  };
  return (
    <BriefRow label="Saved work" value="Its next start puts it back">
      <Button
        size="compact-sm"
        variant="default"
        onClick={() => {
          setConfirming(true);
        }}
      >
        Discard Saved Work
      </Button>
      <FormModal
        opened={confirming}
        onClose={close}
        title="Discard Saved Work"
        size="md"
        error={discard.error?.message ?? null}
        actions={
          <>
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={discard.isPending}
              onClick={() => {
                discard.mutate(undefined, { onSuccess: close });
              }}
            >
              Discard Saved Work
            </Button>
          </>
        }
      >
        <Text size="sm">
          Discard the work this task saved from an earlier run? Its next start begins without it.
          This can't be undone.
        </Text>
      </FormModal>
    </BriefRow>
  );
}
