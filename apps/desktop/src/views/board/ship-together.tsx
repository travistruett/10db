import type { TaskDto } from '@10db/contracts';
import { Button, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useShipTogether, useSplitPullRequest } from '../../daemon/ship-together-queries';
import { FormModal } from '../../shell/form-modal';
import { BriefRow } from './brief-row';

/**
 * The task drawer's word on a pull request the judge put the task in with another, and Split to give it
 * one of its own after a confirm, while the daemon still allows it.
 */
export function ShipTogether({ task }: { readonly task: TaskDto }) {
  const grouping = useShipTogether(task.id, task.workstreamId !== null).data;
  const [confirming, setConfirming] = useState(false);
  const split = useSplitPullRequest(task.id);
  const close = () => {
    setConfirming(false);
    split.reset();
  };
  return (
    <>
      {grouping ? (
        <BriefRow label="Ships with" value={grouping.partnerTitle}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{`One pull request with ${grouping.partnerTitle}.`}</Text>
            {grouping.canSplit ? (
              <Button
                size="compact-sm"
                variant="default"
                onClick={() => {
                  setConfirming(true);
                }}
              >
                Split
              </Button>
            ) : null}
          </Stack>
        </BriefRow>
      ) : null}
      {/* Outside the row: the split ends the grouping before it answers, and a refusal must still show. */}
      <FormModal
        opened={confirming}
        onClose={close}
        title="Split Pull Request"
        size="md"
        error={split.error?.message ?? null}
        actions={
          <>
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button
              loading={split.isPending}
              onClick={() => {
                split.mutate(undefined, { onSuccess: close });
              }}
            >
              Split
            </Button>
          </>
        }
      >
        <Text size="sm">
          Give this task a pull request of its own? It starts again from the base branch, without
          anything it hasn't committed. 10db won't group it again.
        </Text>
      </FormModal>
    </>
  );
}
