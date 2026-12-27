import { Group, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';

/** One line of a select that lists models: the name, dim when a newer model has replaced it. */
export function ModelOptionLine({
  label,
  older,
  checked = false,
}: {
  readonly label: string;
  readonly older: boolean;
  readonly checked?: boolean | undefined;
}) {
  return (
    <Group wrap="nowrap" justify="space-between" gap="sm" w="100%">
      <Text size="sm" {...(older ? { c: 'dimmed' } : {})}>
        {label}
      </Text>
      {checked ? <IconCheck size={14} stroke={1.5} style={{ flex: 'none' }} /> : null}
    </Group>
  );
}
