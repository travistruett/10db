import type { ChatId, ProjectViewDto } from '@10db/contracts';
import { Alert } from '@mantine/core';
import { createContext, useContext } from 'react';
import { useOpenChats } from '../../daemon/chat-queries';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { useAssistantName } from './assistant-name';
import { DISCUSSION_COPY, TopicConversation } from './topic-conversation';

/**
 * Opens a discussion beside the report it is about. A report page provides it; where none does (a finding read
 * from elsewhere), Discuss opens the session instead.
 */
export const OpenDiscussionContext = createContext<((chatId: ChatId) => void) | null>(null);

export function useOpenDiscussion(): ((chatId: ChatId) => void) | null {
  return useContext(OpenDiscussionContext);
}

/** The chat a report's or a finding's Discuss made, docked beside the report. */
export function ReportDiscussion({
  chatId,
  projects,
}: {
  readonly chatId: ChatId;
  readonly projects: readonly ProjectViewDto[];
}) {
  const chats = useOpenChats();
  const chat = chats.data?.find((c) => c.id === chatId) ?? null;
  const assistant = useAssistantName(chat?.projectId, projects);
  if (chat !== null)
    return <TopicConversation chat={chat} assistant={assistant} copy={DISCUSSION_COPY} />;
  return chats.isPending ? (
    <PageLoading shape={PageLoadingShape.Lines} label="Opening the discussion" />
  ) : (
    <Alert color="gray" m="md">
      This discussion is closed. Its session is in Sessions.
    </Alert>
  );
}
