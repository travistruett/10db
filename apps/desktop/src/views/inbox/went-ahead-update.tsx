import type { InboxItemDto, WentAheadUpdate as WentAheadUpdateDto } from '@10db/contracts';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconArrowForwardUp } from '@tabler/icons-react';
import { useState } from 'react';
import { AssumedQuestion } from './assumed-question';
import { assumptionOf } from './assumption';
import { UpdatePage } from './update-page';
import { useViewTaskButton } from './view-task';

/** One question a run answered for itself: what it asked, what it went with, and the way to change that. */
function WentAhead({ item }: { readonly item: InboxItemDto }) {
  const [changing, setChanging] = useState(false);
  const viewTask = useViewTaskButton(item, true, 'xs');
  if (changing) return <AssumedQuestion item={item} />;
  const { question, answer, means, undo } = assumptionOf(item);
  return (
    <Paper component="article" withBorder p="md" aria-label={question}>
      <Stack gap="xs">
        <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
          {question}
        </Text>
        <Text fw={600} c="bright" style={{ overflowWrap: 'anywhere' }}>
          {`It went with: ${answer}`}
        </Text>
        {means === null ? null : (
          <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            {means}
          </Text>
        )}
        {undo === null ? null : (
          <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            {`To undo: ${undo}`}
          </Text>
        )}
        <Group gap="xs">
          {viewTask}
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              setChanging(true);
            }}
          >
            Change the Answer
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

/** A project's questions 10db went ahead on. None waits: each run already took the answer shown. */
export function WentAheadUpdate({ update }: { readonly update: WentAheadUpdateDto }) {
  return (
    <UpdatePage
      update={update}
      icon={IconArrowForwardUp}
      kind="10db assumed an answer"
      projectId={update.projectId}
      start={[]}
    >
      {update.questions.map((item) => (
        <WentAhead key={item.id} item={item} />
      ))}
    </UpdatePage>
  );
}
