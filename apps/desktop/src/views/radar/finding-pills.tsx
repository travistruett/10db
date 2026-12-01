import { Badge, Group } from '@mantine/core';

/** What a report holds that the builder acts on: "2 act" and "1 try" pills, or `empty` when there are none. */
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
      <Badge size="sm" variant="outline" color="gray" tt="none">
        {empty}
      </Badge>
    );
  return (
    <Group gap={6} wrap="nowrap">
      {act === 0 ? null : (
        <Badge size="sm" variant="outline" color="orange" tt="none">{`${String(act)} act`}</Badge>
      )}
      {tryCount === 0 ? null : (
        <Badge
          size="sm"
          variant="outline"
          color="blue"
          tt="none"
        >{`${String(tryCount)} try`}</Badge>
      )}
    </Group>
  );
}
