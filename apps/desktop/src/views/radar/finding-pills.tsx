import { Badge, Group } from '@mantine/core';

/** What a report holds that the builder acts on, tagged as the report tags it ("Act 2", "Try 1"), or `empty`. */
export function FindingPills({
  act,
  tryCount,
  empty = 'Nothing new',
}: {
  readonly act: number;
  readonly tryCount: number;
  readonly empty?: string;
}) {
  if (act === 0 && tryCount === 0)
    return (
      <Badge size="sm" variant="light" color="gray" tt="none">
        {empty}
      </Badge>
    );
  return (
    <Group gap={6} wrap="nowrap">
      {act === 0 ? null : (
        <Badge size="sm" variant="light" color="blue" tt="none">{`Act ${String(act)}`}</Badge>
      )}
      {tryCount === 0 ? null : (
        <Badge
          size="sm"
          variant="light"
          color="violet"
          tt="none"
        >{`Try ${String(tryCount)}`}</Badge>
      )}
    </Group>
  );
}
