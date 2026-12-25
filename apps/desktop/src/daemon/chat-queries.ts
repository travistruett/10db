import type { ArchiveRequest, ChatCreateInput } from '@10db/contracts';
import {
  ArchivePreviewDto,
  ChatDto,
  ChatModelsDto,
  ChatSearchPage,
  DiscussionDto,
  FullAccessPreviewDto,
  ProjectFileMatchDto,
  type AccountId,
  type ChatId,
  type ChatPatchInput,
  type ConversationId,
  type InboxItemId,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { z } from 'zod';
import { readJson, refuse, type DaemonClient } from './client';
import { conversationKeys } from './conversation-queries';
import { useDaemon } from './provider';

// Sessions spec §10: chats, what a fresh tab offers (models, Start from, Recent) and the files an `@`
// mention lists. Every read is parsed with its contract; every mutation refetches the chat lists once
// it settles, and the `chat` event does the same for a change made elsewhere.

export const chatKeys = {
  all: ['chats'],
  open: ['chats', 'open'],
  one: (id: ChatId) => ['chats', 'one', id] as const,
  nested: (id: ChatId) => ['chats', 'nested', id] as const,
  aboutTask: (id: TaskId) => ['chats', 'about-task', id] as const,
  aboutCard: (id: InboxItemId) => ['chats', 'about-card', id] as const,
  recent: (projectId: ProjectId) => ['chats', 'recent', projectId] as const,
  models: (projectId: ProjectId, accountId: AccountId | null = null) =>
    ['chat-models', projectId, accountId] as const,
  files: (conversationId: ConversationId, q: string) =>
    ['conversation-files', conversationId, q] as const,
  search: (q: string) => ['chats', 'search', q] as const,
  fullAccessPreview: (chatId: ChatId) => ['chats', 'full-access-preview', chatId] as const,
} as const;

const ChatList = z.array(ChatDto);
const FileMatches = z.array(ProjectFileMatchDto);

/** How many sessions Recent lists. */
export const RECENT_SESSIONS = 6;

const NO_CHATS: readonly ChatDto[] = [];

/** The open tabs, in the strip's order. */
export function useOpenChats() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: chatKeys.open,
    queryFn: async () => readJson(await client.chats.$get({ query: { open: '1' } }), ChatList),
  });
}

/** The sessions nested in a chat, oldest first, closed and archived ones included. */
export function useNestedChats(id: ChatId): readonly ChatDto[] {
  const { client } = useDaemon();
  const query = useQuery({
    queryKey: chatKeys.nested(id),
    queryFn: async () => readJson(await client.chats.$get({ query: { nestedIn: id } }), ChatList),
  });
  return query.data ?? NO_CHATS;
}

/** One chat by id, open, closed or archived: a discussion's chat is read this way, since its tab may be closed. */
export function useChat(id: ChatId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: id === null ? ['chats', 'one', 'none'] : chatKeys.one(id),
    queryFn: async () =>
      id === null
        ? Promise.reject(new Error('No chat'))
        : readJson(await client.chats[':chatId'].$get({ param: { chatId: id } }), ChatDto),
    enabled: id !== null,
  });
}

/** The chat the builder asks about the task in; null before the first question, and while it is read. */
export function useTaskDiscussion(taskId: TaskId): ChatDto | null {
  const { client } = useDaemon();
  const query = useQuery({
    queryKey: chatKeys.aboutTask(taskId),
    queryFn: async () =>
      readJson(await client.tasks[':taskId'].discussion.$get({ param: { taskId } }), DiscussionDto),
  });
  return query.data?.chat ?? null;
}

/** Makes the task's chat, or answers the one it has. It asks nothing yet. */
export function useDiscussTask(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(await client.tasks[':taskId'].discuss.$post({ param: { taskId } }), ChatDto),
    onSuccess: (chat) => {
      queryClient.setQueryData<DiscussionDto>(chatKeys.aboutTask(taskId), { chat });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: chatKeys.all }),
  });
}

/** The chat the builder asks about the Inbox card in; null before the first question, and while it is read. */
export function useCardDiscussion(cardId: InboxItemId): ChatDto | null {
  const { client } = useDaemon();
  const query = useQuery({
    queryKey: chatKeys.aboutCard(cardId),
    queryFn: async () =>
      readJson(await client.inbox[':id'].discussion.$get({ param: { id: cardId } }), DiscussionDto),
  });
  return query.data?.chat ?? null;
}

/** Makes the card's chat, or answers the one it has. It asks nothing yet. */
export function useDiscussCard(cardId: InboxItemId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(await client.inbox[':id'].discuss.$post({ param: { id: cardId } }), ChatDto),
    onSuccess: (chat) => {
      queryClient.setQueryData<DiscussionDto>(chatKeys.aboutCard(cardId), { chat });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: chatKeys.all }),
  });
}

/** Reads a chat by id now, for a chat that was only just made. */
export function useReadChat(): (id: ChatId) => Promise<ChatDto> {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return (id) =>
    queryClient.query({
      queryKey: chatKeys.one(id),
      queryFn: async () =>
        readJson(await client.chats[':chatId'].$get({ param: { chatId: id } }), ChatDto),
      staleTime: 0,
    });
}

/**
 * Sessions whose title holds `q`, open, closed or archived. The rows of the last search stay while the next
 * one is read, so the panel does not flash empty between keystrokes.
 */
export function useSearchChats(q: string) {
  const { client } = useDaemon();
  const text = q.trim();
  const query = useQuery({
    queryKey: chatKeys.search(text),
    queryFn: async ({ signal }) =>
      readJson(
        await client.chats.search.$get({ query: { q: text } }, { init: { signal } }),
        ChatSearchPage,
      ),
    enabled: text !== '',
    placeholderData: keepPreviousData,
  });
  return { ...query, rows: text === '' ? NO_CHATS : (query.data?.rows ?? NO_CHATS) };
}

/** The project's last sessions, most recent first, the ones that were never written to left out. */
export function useRecentChats(projectId: ProjectId | null) {
  const { client } = useDaemon();
  const query = useQuery({
    queryKey: projectId === null ? ['chats', 'recent', 'none'] : chatKeys.recent(projectId),
    queryFn: async () =>
      projectId === null
        ? NO_CHATS
        : readJson(
            await client.chats.recent.$get({
              query: { projectId, limit: String(RECENT_SESSIONS) },
            }),
            ChatList,
          ),
    enabled: projectId !== null,
  });
  return query.data ?? NO_CHATS;
}

/** What a chat in the project may run on, or the words saying why it runs none yet. */
export function useChatModels(projectId: ProjectId | null, accountId: AccountId | null = null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectId === null ? ['chat-models', 'none'] : chatKeys.models(projectId, accountId),
    queryFn: async () =>
      projectId === null
        ? Promise.reject(new Error('No project'))
        : readJson(
            await client.projects[':projectId']['chat-models'].$get({
              param: { projectId },
              query: accountId === null ? {} : { account: accountId },
            }),
            ChatModelsDto,
          ),
    enabled: projectId !== null,
  });
}

/** What a chat in the project may run on under each account, in the order given; one entry per account. */
export function useAccountsChatModels(
  projectId: ProjectId | null,
  accountIds: readonly AccountId[],
) {
  const { client } = useDaemon();
  return useQueries({
    queries: accountIds.map((accountId) => ({
      queryKey:
        projectId === null ? ['chat-models', 'none'] : chatKeys.models(projectId, accountId),
      queryFn: async () =>
        projectId === null
          ? Promise.reject(new Error('No project'))
          : readJson(
              await client.projects[':projectId']['chat-models'].$get({
                param: { projectId },
                query: { account: accountId },
              }),
              ChatModelsDto,
            ),
      enabled: projectId !== null,
    })),
  });
}

/** The tracked files `q` matches, for an `@` mention; a plain function, since `Mentions` asks for it. */
export async function fetchConversationFiles(
  client: DaemonClient,
  conversationId: ConversationId,
  q: string,
  signal: AbortSignal,
): Promise<ProjectFileMatchDto[]> {
  return readJson(
    await client.conversations[':conversationId'].files.$get(
      { param: { conversationId }, query: { q } },
      { init: { signal } },
    ),
    FileMatches,
  );
}

/** Makes a chat: the tab's place and model are the fresh tab's. Rejects with the daemon's words. */
export function useCreateChat() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ChatCreateInput) =>
      readJson(await client.chats.$post({ json: input }), ChatDto),
    // The new tab is in the strip at once; the refetch after it settles confirms it.
    onSuccess: (chat) => {
      queryClient.setQueryData<readonly ChatDto[]>(chatKeys.open, (held) => [
        ...(held ?? []),
        chat,
      ]);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: chatKeys.all }),
  });
}

/** Renames a chat, moves its tab, or changes its model. */
export function usePatchChat() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ chatId, ...patch }: ChatPatchInput & { readonly chatId: ChatId }) =>
      readJson(await client.chats[':chatId'].$patch({ param: { chatId }, json: patch }), ChatDto),
    // A model or effort change emits no conversation event when no session is warm, so the open
    // conversation is refetched here for the chip to show the pick.
    onSuccess: (chat) =>
      queryClient.invalidateQueries({
        queryKey: conversationKeys.one(chat.conversationId),
        exact: true,
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: chatKeys.all }),
  });
}

/** What Archive answered: the chat archived, or the files it would lose that the builder must see first. */
export type ArchiveAnswer =
  | { readonly archived: true; readonly chat: ChatDto }
  | { readonly archived: false; readonly preview: ArchivePreviewDto };

/**
 * Archives a chat: its tab closes and it leaves the open list. A session on a branch answers 409 with the
 * files that archiving would delete when `request` does not name them all; that is an answer, not a failure.
 */
export function useArchiveChat() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      chatId,
      request,
    }: {
      readonly chatId: ChatId;
      readonly request?: ArchiveRequest;
    }): Promise<ArchiveAnswer> => {
      const res = await client.chats[':chatId'].archive.$post(
        { param: { chatId } },
        request === undefined
          ? undefined
          : // `init.headers` would replace the client's, token included, so only the body is set; the
            // daemon reads the archive's body as text.
            { init: { body: JSON.stringify(request) } },
      );
      if (res.status === 409) {
        // A 409 is an answer, not a failure: the files archiving would delete, for the builder to see first.
        const body: unknown = await res.json().catch(() => null);
        const preview = ArchivePreviewDto.safeParse(body);
        if (preview.success) return { archived: false, preview: preview.data };
        // Any other 409 is a refusal with the daemon's words, such as a move still in flight.
        return refuse(409, body);
      }
      return { archived: true, chat: await readJson(res, ChatDto) };
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: chatKeys.all }),
  });
}

/**
 * Gives a session its Plan. The returned chat, with its `planId`, is written into the open list at once so
 * the panel can open on it; the refetch confirms.
 */
export function useShowPlan() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (chatId: ChatId) =>
      readJson(await client.chats[':chatId'].plan.$post({ param: { chatId } }), ChatDto),
    onSuccess: (chat) => {
      queryClient.setQueryData<readonly ChatDto[]>(chatKeys.open, (held) =>
        held?.map((row) => (row.id === chat.id ? chat : row)),
      );
      // Not awaited: the cache already holds the plan, so the toggle is done once the answer is in.
      void queryClient.invalidateQueries({ queryKey: chatKeys.all });
    },
  });
}

/** Brings an archived chat back. */
export function useUnarchiveChat() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (chatId: ChatId) =>
      readJson(await client.chats[':chatId'].unarchive.$post({ param: { chatId } }), ChatDto),
    onSettled: () => queryClient.invalidateQueries({ queryKey: chatKeys.all }),
  });
}

/** The setup lines of the Full access confirmation, read when it opens and never kept: they follow the account. */
export function useFullAccessPreview(chatId: ChatId, enabled: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: chatKeys.fullAccessPreview(chatId),
    queryFn: async () =>
      readJson(
        await client.chats[':chatId']['full-access'].preview.$get({ param: { chatId } }),
        FullAccessPreviewDto,
      ),
    enabled,
    gcTime: 0,
  });
}
