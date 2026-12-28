import { Box } from '@mantine/core';
import { IconListCheck } from '@tabler/icons-react';
import { EmptyState } from '../../../shell/empty-state';

/** The phone's Plan page of a session without one: what a plan is, and the button that starts it. */
export function NoPlanYet({
  pending,
  onStart,
}: {
  readonly pending: boolean;
  readonly onStart: () => void;
}) {
  return (
    <Box p="md">
      <EmptyState
        icon={IconListCheck}
        title="No Tasks Planned Yet"
        action={{
          label: pending ? 'Starting…' : 'Start Planning',
          emphasis: 'filled',
          onClick: onStart,
        }}
      >
        Talk the work through and the agent writes it up here as goals and tasks. You accept the
        ones you want on the Board.
      </EmptyState>
    </Box>
  );
}
