import { Button, Group, Paper, Text } from '@mantine/core';
import type { ReactNode } from 'react';

/** One slim line above a list about something that waits on the builder, and the button that goes to it. */
export function KnowledgeBanner({
  action,
  onAction,
  children,
}: {
  readonly action: string;
  readonly onAction: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Paper role="status" withBorder px="sm" py={6} bg="var(--mantine-color-yellow-light)">
      <Group gap="xs" justify="space-between" wrap="nowrap">
        <Text size="sm">{children}</Text>
        <Button size="compact-sm" variant="light" color="yellow" flex="none" onClick={onAction}>
          {action}
        </Button>
      </Group>
    </Paper>
  );
}
