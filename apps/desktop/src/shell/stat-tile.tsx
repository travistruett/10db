import { Group, Paper, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import classes from './stat-tile.module.css';

/**
 * One figure on a raised tile: a large count or share, an optional note beside it, and a mark with its label
 * under it. With `onOpen` the whole tile is a button that opens what is behind the figure.
 */
export function StatTile({
  n,
  of,
  mark,
  label,
  onOpen,
}: {
  /** The figure; null reads as a dash when there is nothing to count yet. */
  readonly n: number | string | null;
  readonly of?: string | undefined;
  readonly mark?: ReactNode;
  readonly label: string;
  readonly onOpen?: () => void;
}) {
  const figure = (
    <>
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
    </>
  );
  return onOpen === undefined ? (
    <Paper variant="raised" radius="md" px={16} py={14}>
      {figure}
    </Paper>
  ) : (
    <Paper
      variant="raised"
      radius="md"
      px={16}
      py={14}
      component="button"
      type="button"
      className={classes['opens'] ?? ''}
      onClick={onOpen}
    >
      {figure}
    </Paper>
  );
}
