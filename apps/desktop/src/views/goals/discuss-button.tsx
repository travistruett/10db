import type { GoalId } from '@10db/contracts';
import { Button, Group, Menu, Text } from '@mantine/core';
import { IconChevronDown, IconMessages } from '@tabler/icons-react';
import { useDiscussGoal } from '../../daemon/goal-queries';
import { useShapeOf } from '../../daemon/shape-queries';
import { useOpenSessionNotice } from '../sessions/open-session';

/**
 * Discuss: a new Plan session about the goal, which already knows it. Its menu names the session that
 * planned the goal, when one did, so the builder can go back to that one instead.
 */
export function DiscussButton({ goalId }: { readonly goalId: GoalId }) {
  const discuss = useDiscussGoal(goalId);
  const planned = useShapeOf({ goalId }).data;
  const { open, notice } = useOpenSessionNotice();
  const plannedChat = planned?.chatId ?? null;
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
      <Button.Group>
        <Button
          variant="default"
          size="sm"
          leftSection={<IconMessages size={16} stroke={1.5} aria-hidden />}
          loading={discuss.isPending}
          onClick={start}
        >
          Discuss
        </Button>
        <Menu position="bottom-end">
          <Menu.Target>
            <Button variant="default" size="sm" px={6} aria-label="More ways to discuss this goal">
              <IconChevronDown size={14} aria-hidden />
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={start} disabled={discuss.isPending}>
              New Session About This Goal
            </Menu.Item>
            {plannedChat !== null ? (
              <Menu.Item
                onClick={() => {
                  open(plannedChat);
                }}
              >
                {`Continue “${planned?.title ?? 'the session that planned it'}”`}
              </Menu.Item>
            ) : null}
          </Menu.Dropdown>
        </Menu>
      </Button.Group>
    </Group>
  );
}
