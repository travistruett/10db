import { ActionIcon, Button, Group, Menu, Tooltip } from '@mantine/core';
import { IconDots, IconX } from '@tabler/icons-react';

/**
 * What a failure offers, where the daemon takes it: Retry, then a ⋯ menu with Close Task. Both are quiet, since a
 * stopped line asks nothing of the builder. The row itself opens the task, so there is no Open.
 */
export function FailureActions({
  canRetry,
  canClose,
  retrying = false,
  closing = false,
  onRetry,
  onClose,
}: {
  readonly canRetry: boolean;
  readonly canClose: boolean;
  readonly retrying?: boolean;
  readonly closing?: boolean;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}) {
  return (
    <Group wrap="nowrap" gap={4}>
      {canRetry ? (
        <Button size="xs" variant="subtle" color="gray" loading={retrying} onClick={onRetry}>
          Retry
        </Button>
      ) : null}
      {canClose ? (
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <Tooltip label="More actions">
              <ActionIcon variant="subtle" color="gray" aria-label="More actions" loading={closing}>
                <IconDots size={16} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              leftSection={<IconX size={14} stroke={1.5} />}
              disabled={closing}
              onClick={onClose}
            >
              Close Task
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ) : null}
    </Group>
  );
}
