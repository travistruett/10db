import { Group, Text } from '@mantine/core';
import { StatusDot } from '../../shell/status-dot';

export const ConnectionTone = { Works: 'works', NeedsYou: 'needs-you', Off: 'off' } as const;
export type ConnectionTone = (typeof ConnectionTone)[keyof typeof ConnectionTone];

const TONE_COLOR = {
  [ConnectionTone.Works]: 'teal',
  [ConnectionTone.NeedsYou]: 'yellow',
  [ConnectionTone.Off]: 'gray',
} as const satisfies Record<ConnectionTone, string>;

/** A connection's state: teal when it works, yellow when it needs the builder, gray when it is off. */
export function ConnectionStatus({
  tone,
  label,
}: {
  readonly tone: ConnectionTone;
  readonly label: string;
}) {
  const color = TONE_COLOR[tone];
  return (
    <Group gap={6} wrap="nowrap">
      <StatusDot color={color} />
      <Text size="sm">{label}</Text>
    </Group>
  );
}
