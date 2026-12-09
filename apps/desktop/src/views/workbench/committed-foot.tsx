import type { PassViewDto, TaskId } from '@10db/contracts';
import { Anchor, Group, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { useTurns } from '../../daemon/pass-queries';
import { CodeSpans } from '../../shell/code-spans';
import { focusPassCard } from './pass-card';
import { useMergeTo } from './pr-button';

const SHORT_SHA = 7;

/**
 * A committed page's foot, where the builder committed it: what was committed, and that it ships with the
 * pass's pull request, whose card at the top of the rail is where that is decided.
 */
export function CommittedFoot({
  view,
  taskId,
}: {
  readonly view: PassViewDto;
  readonly taskId: TaskId;
}) {
  const turns = useTurns(taskId).data ?? [];
  const mergeTo = useMergeTo(view);
  const sha = turns.findLast((turn) => turn.keptSha !== null)?.keptSha ?? null;
  const files = new Set(turns.flatMap((turn) => turn.files.map((file) => file.path))).size;
  const committed = sha === null ? 'Committed' : `Committed as \`${sha.slice(0, SHORT_SHA)}\``;
  return (
    <Group gap={6} px="md" py="xs" wrap="nowrap" align="flex-start">
      <IconCheck size={16} stroke={2} color="var(--mantine-color-green-filled)" />
      <Text size="sm" c="dimmed" style={{ flex: 1, minWidth: 0 }}>
        <CodeSpans text={committed} />
        {files === 0 ? '' : ` · ${String(files)} ${files === 1 ? 'file' : 'files'}`}
        {' · '}
        {mergeTo === null ? (
          <Anchor component="button" type="button" size="sm" onClick={focusPassCard}>
            ships with the pass’s pull request
          </Anchor>
        ) : (
          `lands with Merge to ${mergeTo}`
        )}
      </Text>
    </Group>
  );
}
