import { Badge, Group } from '@mantine/core';

/** What a report still holds for the builder to decide, in words that say what is counted ("2 to act on", "1 worth trying"). */
export function FindingPills({
  act,
  tryCount,
}: {
  readonly act: number;
  readonly tryCount: number;
}) {
  return (
    <Group gap={6}>
      {act === 0 ? null : (
        <Badge
          size="sm"
          variant="outline"
          color="blue"
          tt="none"
        >{`${String(act)} to act on`}</Badge>
      )}
      {tryCount === 0 ? null : (
        <Badge
          size="sm"
          variant="outline"
          color="blue"
          tt="none"
        >{`${String(tryCount)} worth trying`}</Badge>
      )}
    </Group>
  );
}
