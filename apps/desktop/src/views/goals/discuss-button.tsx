import type { GoalId } from '@10db/contracts';
import { Button, Group, Text } from '@mantine/core';
import { IconMessages } from '@tabler/icons-react';
import { useDiscussGoal } from '../../daemon/goal-queries';
import { useOpenSessionNotice } from '../sessions/open-session';

/** Discuss: a new session about the goal, which already knows it. The one that planned it opens from Plan. */
export function DiscussButton({ goalId }: { readonly goalId: GoalId }) {
  const discuss = useDiscussGoal(goalId);
  const { open, notice } = useOpenSessionNotice();
  const start = (): void => {
    discuss.mutate(undefined, {
      onSuccess: (chat) => {
        open(chat.id);
      },
    });
  };
  return (
    <Group gap="xs" wrap="nowrap">
      {discuss.isError ? (
        <Text size="xs" c="red" role="alert">
          {`Couldn't start the discussion: ${discuss.error.message}`}
        </Text>
      ) : null}
      {notice}
      <Button
        variant="default"
        size="xs"
        leftSection={<IconMessages size={16} stroke={1.5} aria-hidden />}
        loading={discuss.isPending}
        onClick={start}
      >
        Discuss
      </Button>
    </Group>
  );
}
