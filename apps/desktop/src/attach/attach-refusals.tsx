import { CloseButton, Group, Stack, Text } from '@mantine/core';

/** Why files were refused, one line each, said as it appears: a drop has no other answer. */
export function AttachRefusals({
  reasons,
  onDismiss,
}: {
  readonly reasons: readonly string[];
  readonly onDismiss: () => void;
}) {
  if (reasons.length === 0) return null;
  return (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <Stack role="alert" gap={0} style={{ flex: 1 }}>
        {reasons.map((reason, index) => (
          <Text key={`${String(index)}-${reason}`} size="xs" c="red">
            {reason}
          </Text>
        ))}
      </Stack>
      <CloseButton size="sm" aria-label="Dismiss" onClick={onDismiss} />
    </Group>
  );
}
