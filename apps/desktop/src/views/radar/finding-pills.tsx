import { Badge, Group } from '@mantine/core';

/** What a report holds for the builder, in words that say what is counted ("2 to act on", "1 worth trying"), or "Nothing new". */
export function FindingPills({
  act,
  tryCount,
}: {
  readonly act: number;
  readonly tryCount: number;
}) {
  if (act === 0 && tryCount === 0)
    return (
      <Badge size="sm" variant="light" color="gray" tt="none">
        Nothing new
      </Badge>
    );
  return (
    <Group gap={6}>
      {act === 0 ? null : (
        <Badge size="sm" variant="light" color="blue" tt="none">{`${String(act)} to act on`}</Badge>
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
