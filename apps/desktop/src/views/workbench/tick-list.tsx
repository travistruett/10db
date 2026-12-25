import { Checkbox, Divider, Group, Paper, Stack, Text } from '@mantine/core';
import { Fragment, type ReactNode } from 'react';

/** One tickable row: its words on the line, and what holds it or why it cannot join under them. */
export function TickRow({
  label,
  checked,
  onChange,
  notes,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly notes: readonly string[];
}) {
  return (
    <Stack gap={0} px="md" py={8}>
      <Group justify="space-between" gap="sm" wrap="nowrap">
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
          <Checkbox
            label={label}
            checked={checked}
            onChange={(event) => {
              onChange(event.currentTarget.checked);
            }}
          />
        </Group>
      </Group>
      {notes.map((note) => (
        <Text key={note} size="xs" c="dimmed" pl={28}>
          {note}
        </Text>
      ))}
    </Stack>
  );
}

/** Rows in one bordered card, a hairline between each: the start page's lists and the setup's suggestions. */
export function TickCard({ children }: { readonly children: readonly ReactNode[] }) {
  return (
    <Paper withBorder radius="md">
      {children.map((row, i) => (
        <Fragment key={i}>
          {i > 0 ? <Divider /> : null}
          {row}
        </Fragment>
      ))}
    </Paper>
  );
}
