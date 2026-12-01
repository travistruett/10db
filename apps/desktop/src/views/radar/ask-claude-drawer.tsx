import type { ResearchTopicDto } from '@10db/contracts';
import { Alert, Button, Stack } from '@mantine/core';
import { useEffect, useState } from 'react';
import { useOpenChats } from '../../daemon/chat-queries';
import { useStartTopicConversation } from '../../daemon/radar-topic-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { TopicConversation } from './topic-conversation';

/**
 * Ask Claude: a side drawer holding the draft's optional conversation. The conversation starts the first time the
 * drawer opens, and closing the drawer keeps it.
 */
export function AskClaudeDrawer({
  topic,
  opened,
  onClose,
}: {
  readonly topic: ResearchTopicDto;
  readonly opened: boolean;
  readonly onClose: () => void;
}) {
  const start = useStartTopicConversation(topic.id);
  const chats = useOpenChats();
  const [attempt, setAttempt] = useState(0);
  const needsStart = opened && topic.chatId === null;
  // Each attempt starts it once; Retry after a failure is the next.
  const [tried] = useState(() => new Set<number>());
  useEffect(() => {
    if (!needsStart || tried.has(attempt)) return;
    tried.add(attempt);
    start.mutate();
    // Starting is once per attempt, whatever else the topic's refetches change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsStart, attempt]);
  const chat = chats.data?.find((c) => c.id === topic.chatId) ?? null;
  return (
    <SurfaceDrawer
      opened={opened}
      onClose={onClose}
      label="Ask Claude"
      title="Ask Claude"
      closeLabel="Close Ask Claude"
      widthPx={420}
    >
      {chat !== null ? (
        <TopicConversation chat={chat} />
      ) : start.isError ? (
        <Stack p="md" gap="sm">
          <Alert color="red" title="Couldn't start the conversation">
            {start.error.message}
          </Alert>
          <Button
            variant="default"
            size="sm"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => {
              start.reset();
              setAttempt(attempt + 1);
            }}
          >
            Retry
          </Button>
        </Stack>
      ) : topic.chatId !== null && !chats.isPending ? (
        <Alert color="gray" m="md">
          This topic&apos;s conversation is closed. The form still works.
        </Alert>
      ) : (
        <PageLoading shape={PageLoadingShape.Lines} label="Starting the conversation" />
      )}
    </SurfaceDrawer>
  );
}
