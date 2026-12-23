import { Group, Text } from '@mantine/core';
import { RelativeTime } from '../factory/relative-time';

/** Who wrote what follows, and when. */
export function Author({ name, at }: { readonly name: string; readonly at: string }) {
  return (
    <Group gap={8}>
      <Text size="xs" c="dimmed">
        {name}
      </Text>
      <RelativeTime at={at} />
    </Group>
  );
}
