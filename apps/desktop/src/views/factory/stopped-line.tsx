import { Box, HoverCard, Stack, Text } from '@mantine/core';
import { useCloseTask, useRetryWorkstream } from '../../daemon/queries';
import type { RunWithSteps } from '../../daemon/run-steps';
import { failureLine } from '../board/task-state';
import { FailureActions } from './failure-actions';
import { StatusDot } from '../../shell/status-dot';
import { TaskLine, whyStopped } from './task-line';

/**
 * A stopped run's line: why it stopped, then Retry with Close Task in its menu. Its dot is gray when 10db gave up
 * on the run and red when it failed another way, and opens a card on hover with what happened, what Retry does
 * and the whole reason. The daemon's refusal of an action takes the reason's place.
 */
export function StoppedLine({
  run,
  canRetry,
  canClose,
  when,
  onOpen,
}: {
  readonly run: RunWithSteps;
  readonly canRetry: boolean;
  readonly canClose: boolean;
  readonly when: string;
  readonly onOpen: () => void;
}) {
  const retry = useRetryWorkstream();
  const close = useCloseTask();
  const refusal = retry.error ?? close.error;
  const why = run.stopped?.why ?? run.failureReason;
  return (
    <TaskLine
      mark={
        <HoverCard width={380} position="bottom-start" withArrow openDelay={80}>
          <HoverCard.Target>
            <Box component="span" display="inline-flex" p={4} style={{ cursor: 'default' }}>
              <StatusDot color={run.stopped === null ? 'red' : 'gray'} />
            </Box>
          </HoverCard.Target>
          <HoverCard.Dropdown>
            <Stack gap={8}>
              <Text size="sm">{failureLine(run, canRetry)}</Text>
              {why === null ? null : (
                <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                  {why}
                </Text>
              )}
            </Stack>
          </HoverCard.Dropdown>
        </HoverCard>
      }
      title={run.taskTitle}
      run={run}
      detail={refusal === null ? whyStopped(run) : refusal.message}
      wide
      when={when}
      onOpen={onOpen}
      action={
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
      }
    />
  );
}
