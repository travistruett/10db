import { Checkbox, Divider, Group, Paper, Stack, Text } from '@mantine/core';
import { Fragment, type ReactNode } from 'react';

/** One tickable row: its words on the line, and what holds it or why it cannot join under them. */
export function TickRow({
  label,
  checked,
  disabled,
  onChange,
  detail,
  aside,
  notes,
  menu,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly detail?: string | null;
  readonly aside?: string;
  readonly notes: readonly string[];
  /** The row's own actions, after its aside. */
  readonly menu?: ReactNode;
}) {
  return (
    <Stack gap={0} px="md" py={8}>
      <Group justify="space-between" gap="sm" wrap="nowrap">
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
          <Checkbox
            label={label}
            checked={checked}
            disabled={disabled}
            onChange={(event) => {
              onChange(event.currentTarget.checked);
            }}
          />
          {detail === undefined ? null : (
            <Text size="xs" c="dimmed" ff="monospace" truncate>
              {detail ?? 'No route'}
            </Text>
          )}
        </Group>
        {aside === undefined && menu === undefined ? null : (
          <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
            {aside === undefined ? null : (
              <Text size="xs" c="dimmed">
                {aside}
              </Text>
            )}
            {menu}
          </Group>
        )}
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
