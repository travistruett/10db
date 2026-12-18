import {
  CARD_OPENS,
  CardOpens,
  ChatId,
  ConversationId,
  EventType,
  InboxItemId,
  InboxKind,
  LANE_STATES,
  OnboardingRunDto,
  OnboardingState,
  ORDINARY_CARD_NOTIFY_HOLD_MS,
  type ProjectId,
  shouldNotifyOpened,
  triagedToBuilder,
  WorkstreamState,
  type ChatDto,
  type InboxItemDto,
} from '@10db/contracts';
import { useComputedColorScheme } from '@mantine/core';
import { CancelledError, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { chatKeys, useOpenChats } from '../daemon/chat-queries';
import { conversationQueryOptions, readConversationItems } from '../daemon/conversation-queries';
import { useEventStream } from '../daemon/events';
import { isRunning, useAppStatuses } from '../daemon/onboarding-queries';
import { livePassesOptions } from '../daemon/pass-queries';
import { readJson } from '../daemon/client';
import { useDaemon } from '../daemon/provider';
import {
  inboxQueryOptions,
  queryKeys,
  useInbox,
  useProjects,
  useKeepAwake,
  useWorkstreams,
} from '../daemon/queries';
import { useSessionsSettings } from '../daemon/sessions-settings-queries';
import { useSelectedProject } from '../shell/selected-project';
import { useOpenSession } from '../views/sessions/open-session';
import { useOpenInboxCount } from '../views/inbox/inbox-count';
import {
  firstLineOf,
  listenForChatClicks,
  notifyChatCard,
  notifyChatReplied,
  type ChatTarget,
} from './notify-chat';
import {
  listenForPassClicks,
  notifyPassReady,
  readyPageOf,
  type PassPageTarget,
} from './notify-pass';
import { listenForOnboardingClicks, notifyOnboardingEnded } from './notify-onboarding';
import { answeredNotice, askedNotices, disagreementNotices } from './notify-card';
import {
  bringWindowForward,
  isTauri,
  notifyNewCard,
  notifyText,
  setWindowTheme,
  updateTray,
} from './tauri';

/** How often a card's read is asked again when an event's refetch of the Inbox cancels it. */
const INBOX_READ_ATTEMPTS = 3;

/** Workstreams that hold a lane or wait on the builder: what the menu bar counts as running. */
const BUSY_STATES: readonly WorkstreamState[] = [...LANE_STATES, WorkstreamState.WaitingHuman];

/**
 * How many tasks are running here: the count the menu bar shows, and what stops when this Mac's daemon does.
 * Null until the workstreams are read, or when the read failed.
 */
export function useBusyLaneCount(): number | null {
  return (
    useWorkstreams({ active: true }).data?.filter((w) => BUSY_STATES.includes(w.state)).length ??
    null
  );
}

/**
 * The one event stream, the menu-bar counts, new-card notifications and the native window's theme.
 * Mounted once by AppLayout.
 */
export function useDesktopSync(): void {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { select } = useSelectedProject();
  const lanes = useBusyLaneCount() ?? 0;
  const inbox = useOpenInboxCount();
  const keepAwake = useKeepAwake().data?.active ?? false;

  const scheme = useComputedColorScheme('dark');

  useEffect(() => {
    updateTray({ lanes, inbox, keepAwake });
  }, [lanes, inbox, keepAwake]);

  useEffect(() => {
    setWindowTheme(scheme).catch((error: unknown) => {
      console.warn('10db: could not set the window theme', error);
    });
  }, [scheme]);

  // A click on a ready notification selects its project and page and brings the window forward. The
  // listener is registered once, at mount: a notification sent before it would never report a click.
  const openPage = useRef<(target: PassPageTarget) => void>(() => undefined);
  useEffect(() => {
    openPage.current = (target) => {
      select(target.projectId);
      void navigate({ to: '/workbench', search: { task: target.taskId } });
      bringWindowForward().catch((error: unknown) => {
        console.warn('10db: could not bring the window forward', error);
      });
    };
  });
  useEffect(
    () =>
      listenForPassClicks((target) => {
        openPage.current(target);
      }),
    [],
  );

  // A click on an onboarding notification or toast opens the project's start page at its checklist.
  const openChecklist = useRef<(projectId: ProjectId) => void>(() => undefined);
  useEffect(() => {
    openChecklist.current = (projectId) => {
      select(projectId);
      void navigate({ to: '/workbench', search: { workItOut: true } });
      bringWindowForward().catch((error: unknown) => {
        console.warn('10db: could not bring the window forward', error);
      });
    };
  });
  useEffect(
    () =>
      listenForOnboardingClicks((projectId) => {
        openChecklist.current(projectId);
      }),
    [],
  );

  // A project's run entering proved, failed or committed is told once. A recheck that returns to committed is
  // silent, and the first read of the statuses tells nothing: only a change the window saw is news.
  const appStatuses = useAppStatuses().data;
  const projectList = useProjects().data;
  // A held card's timer fires long after the render that set it, so it reads the names through a mirror.
  const projectNames = useRef(projectList);
  useEffect(() => {
    projectNames.current = projectList;
  }, [projectList]);
  const nameOfProject = (projectId: ProjectId): string | undefined =>
    projectNames.current?.find((project) => project.id === projectId)?.name;
  const lastState = useRef(new Map<ProjectId, OnboardingState | null>());
  const lastSettled = useRef(new Map<ProjectId, OnboardingState>());
  useEffect(() => {
    if (appStatuses === undefined) return;
    for (const status of appStatuses) {
      const was = lastState.current.get(status.projectId);
      const settledBefore = lastSettled.current.get(status.projectId);
      lastState.current.set(status.projectId, status.state);
      if (status.state !== null && !isRunning(status.state))
        lastSettled.current.set(status.projectId, status.state);
      const recheck =
        status.state === OnboardingState.Committed && settledBefore === OnboardingState.Committed;
      const ended =
        was !== undefined &&
        isRunning(was) &&
        !recheck &&
        (status.state === OnboardingState.Proved ||
          status.state === OnboardingState.Failed ||
          status.state === OnboardingState.Committed);
      if (!ended) continue;
      const name = projectList?.find((project) => project.id === status.projectId)?.name;
      client.projects[':projectId'].onboarding
        .$get({ param: { projectId: status.projectId } })
        .then((res) => readJson(res, OnboardingRunDto))
        .then((run) => notifyOnboardingEnded(run, name ?? 'The project'))
        .catch((error: unknown) => {
          console.warn('10db: could not notify about a worked-out app', error);
        });
    }
  }, [appStatuses, projectList, client]);

  // A click on a chat's notification opens its tab and brings the window forward.
  const openSession = useOpenSession();
  const openChat = useRef<(target: ChatTarget) => void>(() => undefined);
  useEffect(() => {
    openChat.current = (target) => {
      openSession(target.chatId).catch((error: unknown) => {
        console.warn('10db: could not open the session', error);
      });
      bringWindowForward().catch((error: unknown) => {
        console.warn('10db: could not bring the window forward', error);
      });
    };
  });
  useEffect(
    () =>
      listenForChatClicks((target) => {
        openChat.current(target);
      }),
    [],
  );

  // A chat that goes from working to idle has replied: while the window is behind another app, and the
  // builder wants it, the reply's first line is a notification.
  const chats = useOpenChats().data;
  const notifyReplies = useSessionsSettings().data?.notifyReplies ?? true;
  const states = useRef(new Map<string, string>());
  useEffect(() => {
    if (chats === undefined) return;
    const before = states.current;
    states.current = new Map(chats.map((chat) => [chat.id, chat.conversation.state]));
    if (!isTauri() || !notifyReplies) return;
    for (const chat of chats) {
      const was = before.get(chat.id);
      const now = chat.conversation.state;
      const replied =
        (was === 'running' || was === 'stopping') && (now === 'idle_warm' || now === 'idle_cold');
      if (!replied) continue;
      readConversationItems(client, chat.conversationId)
        .then((items) => {
          const reply = items.findLast((item) => item.kind === 'agent_message');
          return notifyChatReplied(
            { chatId: chat.id, projectId: chat.projectId },
            chat.title,
            reply?.kind === 'agent_message' ? firstLineOf(reply.text) : '',
          );
        })
        .catch((error: unknown) => {
          console.warn('10db: could not notify about a reply', error);
        });
    }
  }, [chats, notifyReplies, client]);

  /** The chat a card was raised by, from the open tabs or, for a closed one, the conversation's owner. */
  async function chatOfCard(item: InboxItemDto): Promise<(ChatTarget & { title: string }) | null> {
    const conversationId = ConversationId.safeParse(item.detail?.['conversationId']);
    if (!conversationId.success) return null;
    const open = queryClient.getQueryData<readonly ChatDto[]>(chatKeys.open);
    const chat = open?.find((c) => c.conversationId === conversationId.data);
    if (chat !== undefined)
      return { chatId: chat.id, projectId: chat.projectId, title: chat.title };
    const conversation = await queryClient.query(
      conversationQueryOptions(client, conversationId.data),
    );
    const owner = ChatId.safeParse(conversation.owner.id);
    return conversation.owner.kind === 'chat' && owner.success
      ? { chatId: owner.data, projectId: item.projectId, title: item.title }
      : null;
  }

  /** The open cards; a read cancelled by the next event's refetch of the Inbox is asked again. */
  async function openCards() {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await queryClient.query(inboxQueryOptions(client));
      } catch (error) {
        if (!(error instanceof CancelledError) || attempt >= INBOX_READ_ATTEMPTS) throw error;
      }
    }
  }

  // An ordinary card waits like the phone's push: it is told only if it is still open, and still worth a
  // notification, when the hold ends. One timer per card, so an opened and a triaged event tell it once. A
  // card an app restart loses stays in the Inbox and the badge.
  const holds = useRef(new Map<InboxItemId, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = holds.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  function holdCard(id: InboxItemId): void {
    if (holds.current.has(id)) return;
    holds.current.set(
      id,
      setTimeout(() => {
        holds.current.delete(id);
        openCards()
          .then(async (items) => {
            const item = items.find((candidate) => candidate.id === id);
            if (item !== undefined && shouldNotifyOpened(item))
              await notifyNewCard(item, nameOfProject(item.projectId));
          })
          .catch((error: unknown) => {
            console.warn('10db: could not notify about a held card', error);
          });
      }, ORDINARY_CARD_NOTIFY_HOLD_MS),
    );
  }

  async function notifyOpened(id: string): Promise<void> {
    const items = await openCards();
    const opened = InboxItemId.safeParse(id);
    if (!opened.success) return;
    const item = items.find((candidate) => candidate.id === opened.data);
    if (!item) return;
    // A worked-out app's card is told by the checklist's own toast or notification.
    const opens = CardOpens.safeParse(item.detail?.[CARD_OPENS]);
    if (opens.success && opens.data.to === 'onboarding') return;
    const ready = readyPageOf(item);
    if (ready === null) {
      if (!shouldNotifyOpened(item)) return;
      // A chat's card is worded for its session and its click opens the tab: told at once.
      const chat = await chatOfCard(item);
      if (chat !== null) {
        await notifyChatCard(chat, chat.title, item);
        return;
      }
      if (item.kind === InboxKind.Permission) {
        await notifyNewCard(item, nameOfProject(item.projectId));
        return;
      }
      holdCard(item.id);
      return;
    }
    // Without the passes the notification names the item, not the page: it is never dropped for them.
    const passes = await queryClient.query(livePassesOptions(client)).catch(() => []);
    await notifyPassReady(
      item,
      ready,
      passes.find((view) => view.pass.id === ready.passId),
    );
  }

  // A card whose recipients disagreed is the builder's again; the first refetch that shows it says so.
  const openBefore = useRef<readonly InboxItemDto[]>([]);
  const inboxItems = useInbox().data;
  useEffect(() => {
    if (inboxItems === undefined) return;
    for (const notice of [
      ...disagreementNotices(openBefore.current, inboxItems),
      ...askedNotices(openBefore.current, inboxItems),
    ])
      notifyText(notice.title, notice.body).catch((error: unknown) => {
        console.warn('10db: could not notify about a stakeholder', error);
      });
    openBefore.current = inboxItems;
  }, [inboxItems]);

  useEventStream((event) => {
    if (!isTauri()) return;
    if (event.type === EventType.StakeholderSendChanged) {
      // The refetch this event started has not replaced the Open cards yet, so the card is still there.
      const notice = answeredNotice(event.data, queryClient.getQueryData(queryKeys.inbox) ?? []);
      if (notice) {
        notifyText(notice.title, notice.body).catch((error: unknown) => {
          console.warn('10db: could not notify about an answer', error);
        });
      }
      return;
    }
    // A card placed with the builder after triage is as new to them as one that opened there.
    const triaged = event.type === EventType.InboxTriaged && triagedToBuilder(event.data);
    if (event.type !== EventType.InboxOpened && !triaged) return;
    notifyOpened(event.entityId).catch((error: unknown) => {
      console.warn('10db: could not notify about a new card', error);
    });
  });
}
