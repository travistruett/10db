import type { TaskDto } from '@10db/contracts';
import { Button, Group, Text } from '@mantine/core';
import { useState } from 'react';
import { useShipTogether, useSplitPullRequest } from '../../daemon/ship-together-queries';
import { FormModal } from '../../shell/form-modal';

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
        <Group gap="sm" wrap="wrap">
          <Text size="sm" c="dimmed">
            Ships in one pull request with {grouping.partnerTitle}.
          </Text>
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
        </Group>
      ) : null}
      {/* Outside the line: the split ends the grouping before it answers, and a refusal must still show. */}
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
          Give this task a pull request of its own? Its run stops and starts again from the base
          branch, without anything it hasn't committed. 10db won't group it again.
        </Text>
      </FormModal>
    </>
  );
}
