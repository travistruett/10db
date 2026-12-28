import { Group, Paper, Text } from '@mantine/core';
import type { ReactNode } from 'react';

/** One figure on a raised tile: a large count, an optional "of" note, and a mark with its label under it. */
export function StatTile({
  n,
  of,
  mark,
  label,
}: {
  /** The count; null reads as a dash when there is nothing to count yet. */
  readonly n: number | null;
  readonly of?: string | undefined;
  readonly mark: ReactNode;
  readonly label: string;
}) {
  return (
    <Paper variant="raised" radius="md" px={16} py={14}>
      <Group gap={8} align="baseline">
        <Text
          fz={24}
          fw={600}
          lh={1}
          c={n === null || n === 0 ? 'dimmed' : 'bright'}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {n ?? '—'}
        </Text>
        {of === undefined ? null : (
          <Text size="xs" c="dimmed">
            {of}
          </Text>
        )}
      </Group>
      <Group gap={6} mt={12} wrap="nowrap" align="center">
        {mark}
        <Text size="xs" lh={1.25} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          {label}
        </Text>
      </Group>
    </Paper>
  );
}
