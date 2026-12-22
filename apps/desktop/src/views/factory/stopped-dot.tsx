import { Box, Group, HoverCard, Stack, Text } from '@mantine/core';
import { useCloseTask, useRetryWorkstream } from '../../daemon/queries';
import type { RunWithSteps } from '../../daemon/run-steps';
import { failureLine } from '../board/task-state';
import { FailureActions } from './failure-actions';
import { StatusDot } from './status-dot';

/**
 * A stopped line's dot (gray when 10db gave up on it, red when it failed another way), which opens a card on hover: what happened and what Retry does, the whole
 * reason, then Retry with Close Task in its menu (`FailureActions`); the line itself opens the task. The card
 * lives in a portal, so its clicks stop here and never reach the line's own button.
 */
export function StoppedDot({
  run,
  canRetry,
  canClose,
}: {
  readonly run: RunWithSteps;
  readonly canRetry: boolean;
  readonly canClose: boolean;
}) {
  const retry = useRetryWorkstream();
  const close = useCloseTask();
  const refusal = retry.error ?? close.error;
  const why = run.stopped?.why ?? run.failureReason;
  return (
    <HoverCard width={380} position="bottom-start" withArrow openDelay={80}>
      <HoverCard.Target>
        <Box component="span" display="inline-flex" p={4} style={{ cursor: 'default' }}>
          <StatusDot color={run.stopped === null ? 'red' : 'gray'} />
        </Box>
      </HoverCard.Target>
      <HoverCard.Dropdown
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <Stack gap={8}>
          <Text size="sm">{failureLine(run, canRetry)}</Text>
          {why === null ? null : (
            <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
              {why}
            </Text>
          )}
          {refusal === null ? null : (
            <Text size="xs" c="red">
              {refusal.message}
            </Text>
          )}
          <Group justify="flex-end">
            <FailureActions
              canRetry={canRetry}
              canClose={canClose}
              retrying={retry.isPending}
              closing={close.isPending}
              onRetry={() => {
                close.reset();
                retry.mutate({ id: run.id });
              }}
              onClose={() => {
                retry.reset();
                close.mutate(run.taskId);
              }}
            />
          </Group>
        </Stack>
      </HoverCard.Dropdown>
    </HoverCard>
  );
}
