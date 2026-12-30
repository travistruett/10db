import type { ProjectViewDto, ResearchTopicDto } from '@10db/contracts';
import { Alert, Button, Stack } from '@mantine/core';
import { useEffect, useState } from 'react';
import { useOpenChats } from '../../daemon/chat-queries';
import { useStartTopicConversation } from '../../daemon/radar-topic-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { conversationProject, useAssistantName } from './assistant-name';
import { TopicConversation } from './topic-conversation';

/**
 * What the assistant's panel holds: the draft's optional conversation. It is mounted only while the panel is open, and the
 * conversation starts the first time it is; closing the panel keeps it.
 */
export function TopicAssistant({
  topic,
  projects,
}: {
  readonly topic: ResearchTopicDto;
  readonly projects: readonly ProjectViewDto[];
}) {
  const start = useStartTopicConversation(topic.id);
  const chats = useOpenChats();
  const [attempt, setAttempt] = useState(0);
  const needsStart = topic.chatId === null;
  // Each attempt starts it once; Retry after a failure is the next.
  const [tried] = useState(() => new Set<number>());
  useEffect(() => {
    if (!needsStart || tried.has(attempt)) return;
    tried.add(attempt);
    start.mutate();
    // Starting is once per attempt, whatever else the topic's refetches change.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [needsStart, attempt]);
  const chat = chats.data?.find((c) => c.id === topic.chatId) ?? null;
  // Once the conversation exists its own project names its agent, whatever the topic's projects become since.
  const assistant = useAssistantName(
    chat?.projectId ?? conversationProject(topic.projects, projects),
    projects,
  );
  return (
    <>
      {chat !== null ? (
        <TopicConversation key={chat.id} chat={chat} assistant={assistant} />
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
    </>
  );
}
