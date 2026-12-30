import {
  COMPACTED_NOTICE,
  ConversationState,
  FolderHolderKind,
  FolderWhileHeld,
  INBOX_PAGE_SIZE_MAX,
  WorkPlace,
  InboxListState,
  type ChatContextLimit,
  type ChatDto,
  type ConversationItemDto,
  type ShapeFileDto,
  type ShapeProposalDto,
  type Effort,
  type ProjectViewDto,
  type SecondOpinionId,
  type ToolCallView,
  IN_TURN_STATES,
} from '@10db/contracts';
import { Alert, Box, Button, Group, Text } from '@mantine/core';
import { useClipboard, useElementSize } from '@mantine/hooks';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { useFrameSlots } from '../../shell/frame-slots';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { clockTime } from '../../shell/relative';
import { ConversationList, WorkingLine } from '../../conversation';
import { Composer } from '../../conversation/composer';
import { sentHistory } from '../../conversation/composer-history';
import { ConversationLayout } from '../../conversation/conversation-layout';
import { useConversationFind } from '../../conversation/find-bar';
import { ContextRing } from '../../conversation/context-ring';
import { composerPhase } from '../../conversation/composer-phase';
import { afterFailedSend, EMPTY_DRAFT, hasContent, type Draft } from '../../conversation/drafts';
import { escapeHasOwner, escapeIsTaken } from '../../conversation/escape';
import { focusAtEnd } from '../../conversation/focus-at-end';
import { itemEntries, turnAhead } from '../../conversation/item-entries';
import { ModelMenu } from '../../conversation/model-menu';
import { nameOf } from '../../conversation/model-menu-options';
import {
  BackgroundTasks,
  BackgroundToggle,
  RunningSubagents,
} from '../../conversation/background-tasks';
import { SubagentControlsProvider } from '../../conversation/subagent-controls';
import { SubagentDrawer } from './subagent-drawer';
import { streamingOf } from '../../conversation/live-items';
import { latestTodos, TodoList } from '../../conversation/todo-list';
import {
  DockedAsk,
  PermissionRequest,
  pendingAsks,
  useConversationCards,
} from '../../conversation/permission-request';
import type { Streaming } from '../../conversation/working-line';
import { useDictationTidy } from '../../daemon/dictation-queries';
import { DaemonRequestError } from '../../daemon/client';
import {
  fetchConversationFiles,
  useChatModels,
  useNestedChats,
  usePatchChat,
  useShowPlan,
} from '../../daemon/chat-queries';
import { useChatChanges } from '../../daemon/chat-changes-queries';
import { useChatWork, useChooseWork } from '../../daemon/chat-work-queries';
import {
  useConversation,
  useConversationItemsState,
  useConversationLive,
  useRedoConversation,
  useSendConversationMessage,
  useSendNow,
  useStartFresh,
  useStopConversation,
  useStopSubagent,
  useToolCallFull,
} from '../../daemon/conversation-queries';
import { useModels } from '../../daemon/model-queries';
import { useProjectFolder } from '../../daemon/project-folder-queries';
import { useDaemon, useDaemonStatus } from '../../daemon/provider';
import { useInboxPage } from '../../daemon/queries';
import { useHandBack, useTakeover, useTakeoverCommand } from '../../daemon/takeover-queries';
import dayjs from 'dayjs';
import { chatEntries } from './chat-entries';
import { proposalTitle } from './plan/proposal-text';
import { cardsAfterTheirTurns } from './second-opinion/card-place';
import { SecondOpinionDialog } from './second-opinion/second-opinion-dialog';
import { secondOpinionEntry } from './second-opinion/second-opinion-entry';
import { useOpenSecondOpinion } from '../../daemon/second-opinion-queries';
import { FolderWait } from './folder-wait';
import { keepingHolders } from './folder-holders';
import { canNest } from './nested';
import { withNestedCards } from './nested-cards';
import { useOpenSession, useOpenTask } from './open-session';
import type { RowState } from './row-state';
import { useTaskSession } from '../../daemon/task-session-queries';
import { sessionAnnouncement, type SessionEvent } from './session-announcements';
import { JudgeLine } from '../../conversation';
import { SessionTitle } from './session-title';
import { useSendNested } from './use-send-nested';
import { useWorkChoiceBar } from './use-work-choice-bar';
import { settledWords, WorkBar } from './work-bar';
import { ChangesDrawer, BESIDE_PX, DRAWER_WIDTH } from './changes-drawer';
import { changesChoice } from './changes-choice';
import { ChangesPanel } from './changes-panel';
import { dropNotes } from './plan/drop-notes';
import { planChoice, usePlanOpen } from './plan/plan-choice';
import { DROP_AREA, PLANNING_PLACEHOLDER } from './plan/plan-words';
import { planEventEntry } from './plan/plan-entries';
import { NoPlanYet } from './plan/no-plan-yet';
import { PlanPanel } from './plan/plan-panel';
import { PlanSide, planBeside } from './plan/plan-side';
import { addFiles } from '../../conversation/dropped-files';
import {
  useRemoveChatFile,
  useSetPlanning,
  useShapeView,
  useUploadChatFile,
} from '../../daemon/shape-queries';
import { AttachedChips } from './attached-chips';
import { attachedFiles, useWaitingFiles } from './attached-files';
import { changesTotals, withQuote } from './changes-files';
import { ChatAccessControl } from './full-access';
import { GitStepButton } from './git-step-button';
import { useSessionKeys } from './use-session-keys';
import { sessionPlace } from './session-meta';
import { SessionPage, SessionPages } from './session-pages';
import { SessionStrip } from './session-strip';
import type { SessionActions } from './session-menu';
import { TerminalBanner } from './terminal-banner';
import { draftKey, sessionDrafts, useSessionDraft } from './session-drafts';

/** Under this width of the tab itself the composer drops its long labels. */
const NARROW_PX = 640;
/** Said in the open while a fresh start has to wait, so the builder sees it without opening the ring's card. */
const FRESH_WAITS = 'A fresh start is waiting for this turn and its background work to finish.';

export interface ChatTabProps {
  readonly chat: ChatDto;
  /** The chat's project; undefined once the project was removed from 10db. */
  readonly project: ProjectViewDto | undefined;
  /** Says something to the screen's one polite live region. */
  readonly onAnnounce?: (message: string) => void;
  /** The title row's title, which is also the session switcher. */
  readonly switcherFor: (label: string) => ReactNode;
  /** What the title row's ⋯ menu does besides renaming, Show Plan Tasks and Open in Terminal. */
  readonly actions: Omit<
    SessionActions,
    'onRename' | 'onOpenInTerminal' | 'onTogglePlan' | 'planOpen' | 'onSecondOpinion'
  >;
  /** What the panel's row shows for an open session, which its card in the conversation it is nested in shows too. */
  readonly stateOf: (chat: ChatDto) => RowState | undefined;
  readonly renaming?: boolean;
  readonly onRenamed?: () => void;
  /** The builder asked to open the chat in a terminal from the strip. */
  readonly openingTerminal?: boolean;
  readonly onTerminalAsked?: () => void;
}

/** What stands where a sealed chat's composer was: its work moved to a task, which the line opens. */
function HandedOffLine({ chat }: { readonly chat: ChatDto }) {
  const session = useTaskSession(chat.taskId).data;
  const openTask = useOpenTask();
  return (
    <Group
      mx="md"
      my="sm"
      px="sm"
      py="xs"
      gap="sm"
      wrap="nowrap"
      justify="space-between"
      style={{
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-md)',
      }}
    >
      <Text size="sm" role="status">
        This chat handed its work to <b>{session?.title ?? 'a task'}</b>. It&apos;s read-only now.
      </Text>
      {session === undefined ? null : (
        <Button
          size="xs"
          variant="default"
          onClick={() => {
            void openTask({ taskId: session.taskId, projectId: chat.projectId });
          }}
        >
          Open Task
        </Button>
      )}
    </Group>
  );
}

/**
 * A chat's tab (sessions UI spec §4, §12): the title row, then the kit's conversation column: the
 * conversation, the cards it waits on pinned above the composer, and the composer. Each state M5a reaches has its words.
 */
export function ChatTab({
  chat,
  project,
  onAnnounce,
  switcherFor,
  actions,
  stateOf,
  renaming,
  onRenamed,
  openingTerminal,
  onTerminalAsked,
}: ChatTabProps) {
  const conversationQuery = useConversation(chat.conversationId);
  const conversation = conversationQuery.data ?? chat.conversation;
  const { items, loading } = useConversationItemsState(chat.conversationId);
  const live = useConversationLive(chat.conversationId);
  const loadFull = useToolCallFull(chat.conversationId, items);
  // The tab's own width, not the window's; an unmeasured tab reads 0 and is not narrow.
  const { ref: sizeRef, width } = useElementSize();
  const narrow = width > 0 && width < NARROW_PX;
  const daemon = useDaemonStatus();
  const { client } = useDaemon();
  const key = draftKey.chat(chat.id);
  const [draft, setDraft] = useSessionDraft(key);
  const tidy = useDictationTidy(chat.projectId);
  const send = useSendConversationMessage();
  const stop = useStopConversation();
  const stopSubagent = useStopSubagent();
  const redo = useRedoConversation();
  const sendNow = useSendNow();
  const startFresh = useStartFresh();
  const sendNested = useSendNested(chat);
  const nested = useNestedChats(chat.id);
  const openSession = useOpenSession();
  const patch = usePatchChat();
  const setLimit = usePatchChat();
  // The chat's project's latest resolved cards, so a card answered in the transcript still shows its answer.
  const resolved = useInboxPage({
    state: InboxListState.Resolved,
    project: chat.projectId,
    page: 1,
    pageSize: INBOX_PAGE_SIZE_MAX,
  });
  const openTask = useOpenTask();
  const open = useConversationCards(chat.conversationId);
  const asks = pendingAsks(open);
  const [sendError, setSendError] = useState<string | null>(null);
  const inTerminal = conversation.state === ConversationState.TakenOver;
  const takeover = useTakeover(chat.conversationId, inTerminal);
  const handBack = useHandBack();
  const takeoverCommand = useTakeoverCommand();
  const clipboard = useClipboard({ timeout: 1500 });
  // A command the clipboard refused, which the banner shows to copy by hand: the open's, or Copy Command's.
  const [uncopied, setUncopied] = useState<string | null>(null);
  const [lastCommand, setLastCommand] = useState<string | null>(null);
  const [modelRefusal, setModelRefusal] = useState<string | null>(null);
  // A git step, an access change or Show Plan Tasks the daemon refused or that failed, until the builder dismisses it.
  const [refused, setRefused] = useState<string | null>(null);
  const models = useChatModels(chat.projectId);
  const folder = useProjectFolder(chat.projectId);
  const work = useChatWork(chat.id);
  const choose = useChooseWork();
  // Changes: the button shows once anything changed; the builder's choice to open or close it holds for the session.
  // A session that has not chosen where to work, or is moving, has no root to read yet: the daemon refuses.
  const placed = chat.work?.place === WorkPlace.Here || chat.work?.place === WorkPlace.Branch;
  const changes = useChatChanges(chat.id, placed);
  const totals = changes.data === undefined ? null : changesTotals(changes.data.files);
  const hasChanges = totals !== null && totals.files > 0;
  // A session whose worktree is gone has no diff to read; its pull request has the changes, which the drawer links.
  const offersChanges =
    hasChanges || (changes.isError && (work.data?.pullRequest ?? null) !== null);
  const [changesOpen, setChangesOpen] = useState(() => changesChoice.get(chat.id) === true);
  // The Plan panel: it opens by itself when the plan gets its first row, or when the builder switches Planning on,
  // and stays as they leave it; a column beside the conversation when the tab holds both, a drawer over it when not.
  const { planId } = chat;
  const planView = useShapeView(planId);
  // Only once the plan has been read: a plan still loading is not an empty one.
  const planHasRows = planView.data !== undefined && planView.data.proposals.length > 0;
  const planOpen = usePlanOpen(chat.id, chat.planId !== null, chat.planning);
  useEffect(() => {
    if (planHasRows) planChoice.firstRow(chat.id);
  }, [chat.id, planHasRows]);
  const besidePlan = planBeside(width);
  // On the phone the Plan and the Changes are pages of the session, and looking at the plan is not Planning: only
  // the chip under the composer switches that.
  const { listFirst } = useFrameSlots();
  const [page, setPage] = useState<SessionPage>(SessionPage.Chat);
  const showPlan = useShowPlan();
  const setPlanning = useSetPlanning();
  // The one way the panel opens or closes for a session with a plan: the daemon's Planning switch first, so the
  // chip, the panel and what the agent may do never disagree; a refusal leaves all three as they were.
  const setPlanOpen = (open: boolean): void => {
    setPlanning.mutate(
      { chatId: chat.id, on: open },
      {
        onSuccess: () => {
          planChoice.set(chat.id, open);
        },
        onError: (error: unknown) => {
          setRefused(
            `Couldn't switch Planning ${open ? 'on' : 'off'}: ${error instanceof Error ? error.message : String(error)}`,
          );
        },
      },
    );
  };
  const togglePlan = (): void => {
    if (chat.planId !== null) {
      setPlanOpen(!planOpen);
      return;
    }
    if (showPlan.isPending) return;
    // The answer's chat goes into the cache; the panel opens once it is in.
    showPlan.mutate(chat.id, {
      onSuccess: () => {
        planChoice.set(chat.id, true);
      },
      onError: (error: unknown) => {
        setRefused(
          `Couldn't show the Plan: ${error instanceof Error ? error.message : String(error)}`,
        );
      },
    });
  };
  const [why, setWhy] = useState<{
    readonly ids: readonly string[];
    readonly nonce: number;
  } | null>(null);
  // The Second Opinion dialog is open on this opinion; the conversation's item is its live copy.
  const [opinionId, setOpinionId] = useState<SecondOpinionId | null>(null);
  const openOpinion = useOpenSecondOpinion();
  const shownOpinion = (() => {
    const item = items.find((i) => i.kind === 'second_opinion' && i.opinion.id === opinionId);
    if (opinionId === null) return null;
    if (item?.kind === 'second_opinion') return item.opinion;
    // The item arrives with the conversation's next read; the draft's own answer stands in until then.
    return openOpinion.data?.id === opinionId ? openOpinion.data : null;
  })();
  const canAskOpinion = project !== undefined && conversation.state !== 'sealed';
  const askSecondOpinion = (): void => {
    openOpinion.mutate(chat.id, {
      onSuccess: (body) => {
        setOpinionId(body.id);
      },
      onError: (error) => {
        setSendError(error.message);
      },
    });
  };
  // Reasons files were refused, including those a New Plan tab left for this session.
  const [refusedFiles, setRefusedFiles] = useState<readonly string[]>(() =>
    dropNotes.take(chat.id),
  );
  const toggleChanges = (): void => {
    changesChoice.set(chat.id, !changesOpen);
    setChangesOpen(!changesOpen);
  };
  useSessionKeys((key) => {
    if (key.kind !== 'changes' || (!offersChanges && !changesOpen)) return false;
    toggleChanges();
    return true;
  });
  const workChoice = useWorkChoiceBar(chat);
  const { askedAt, asking, shownSettled } = workChoice;
  const place = chat.work?.place ?? null;
  // The branch the checkout is on, as the work state read it; Your folder's read stands in until it arrives.
  const checkoutBranch = work.data?.branch ?? folder?.branch ?? null;
  const movingTo = place === WorkPlace.Moving ? (chat.work?.branch ?? null) : null;
  // Holders that keep this chat's turn from writing: Send asks before a message runs.
  const keeping = keepingHolders(chat, folder);
  // A message that chose to wait is listed by the daemon as this chat waiting, whoever still holds the folder.
  const waiting = (folder?.holders ?? []).some(
    (h) => h.kind === FolderHolderKind.WaitingChat && h.chatId === chat.id,
  );
  // A send that names no folder would cancel the wait, so while the chat waits it asks to keep waiting.
  const whileWaiting: FolderWhileHeld | undefined = waiting ? FolderWhileHeld.Wait : undefined;
  const modelRows = useModels(null);
  const offered = models.data?.offered ?? [];
  const named = conversation.model ?? models.data?.default ?? null;
  const input = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const caps = conversation.capabilities;
  const working = IN_TURN_STATES.has(conversation.state);
  const removed = project === undefined;
  // A session with a plan always has the Planning switch, since its plan can still be read; one without gets it unless its conversation is sealed, its project was removed or the daemon is out of reach.
  const offersPlan =
    planId !== null ||
    (conversation.state !== 'sealed' && !removed && daemon.kind !== 'reconnecting');

  // Files dropped, picked or pasted into the session are kept in its plan's folder, with no plan made; they
  // wait beside the composer and go with the next message, which shows a chip for each.
  const uploadChatFile = useUploadChatFile();
  const removeChatFile = useRemoveChatFile();
  const attached = useWaitingFiles(attachedFiles, chat.id);
  // Written to the store, never to this tab's own state, so a tab switch loses nothing.
  const holdFiles = (change: (now: readonly ShapeFileDto[]) => readonly ShapeFileDto[]): void => {
    attachedFiles.change(chat.id, change);
  };
  // Leave Out removes the stored file too. The chip goes at once, so a Send pressed meanwhile does not name it,
  // and comes back with the reason when the daemon could not remove it.
  const detach = (file: ShapeFileDto): void => {
    holdFiles((now) => now.filter((held) => held.id !== file.id));
    removeChatFile.mutateAsync({ chatId: chat.id, fileId: file.id }).catch((error: unknown) => {
      // A conflict is a message that took the file first: there is nothing left to leave out.
      if (!(error instanceof DaemonRequestError && error.status === 409))
        holdFiles((now) => [...now, file]);
      setRefusedFiles([
        `Couldn't leave out ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
      ]);
    });
  };
  const bringFiles = async (files: File[]): Promise<void> => {
    const kept: ShapeFileDto[] = [];
    const reasons = await addFiles(files, planView.data?.files.length ?? attached.length, {
      upload: async (file) => {
        const made = await uploadChatFile.mutateAsync({ chatId: chat.id, file });
        kept.push(made);
        return made;
      },
    });
    holdFiles((now) => [...now, ...kept]);
    setRefusedFiles(reasons);
  };

  const post = async (d: Draft, files: readonly ShapeFileDto[] = []): Promise<void> => {
    const chosen = whileWaiting;
    await send.mutateAsync({
      conversationId: chat.conversationId,
      text: d.text,
      mentions: d.mentions,
      pictures: d.pictures,
      fileIds: files.map((file) => file.id),
      ...(chosen === undefined ? {} : { folder: chosen }),
    });
  };
  // The builder's message takes the waiting files with it. They are read from the store when it goes: a Send
  // pressed during an upload runs after it, from the render at the press.
  const withWaitingFiles = (
    deliver: (files: readonly ShapeFileDto[]) => Promise<unknown>,
  ): Promise<void> => attachedFiles.sendWith(chat.id, deliver);

  // On the phone focus in the composer opens the keyboard over the conversation, so only a tap on it does.
  const focusComposer = (): void => {
    if (!listFirst) input.current?.focus();
  };

  // The composer takes the cursor when the tab is shown (a chat made from a fresh tab keeps typing).
  useEffect(() => {
    const field = input.current;
    // A chat in the terminal puts the focus on Hand Back, the likely next act; a bar asking where the work
    // happens takes it, so 1, 2 and Esc work at once.
    if (field === null || inTerminal || asking || listFirst) return;
    focusAtEnd(field);
    // The focus moves when the tab is shown, not each time the chat changes state.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [chat.id]);

  // A chat made by a send in a fresh tab sends what the fresh tab sent as soon as it is drawn; a failure
  // puts it back in this tab's input, so the next send goes to this conversation and never to a second chat.
  useEffect(() => {
    const request = sessionDrafts.takeSendRequest(key);
    if (request === null) return;
    withWaitingFiles((files) => post(request.draft, files)).catch((error: unknown) => {
      sessionDrafts.set(key, afterFailedSend(sessionDrafts.get(key), request.draft));
      setSendError(error instanceof Error ? error.message : String(error));
    });
    // The request is taken once per tab; `post` is the tab's own.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [key]);

  // Esc is Stop, unless it belongs to something open on top, a form that keeps it or a waiting card.
  const stopNow = (): void => {
    stop.mutate(chat.conversationId);
  };
  const closeChanges = (): void => {
    changesChoice.set(chat.id, false);
    setChangesOpen(false);
  };
  // The subagent open beside the conversation, by its call.
  const [openSubagent, setOpenSubagent] = useState<string | null>(null);
  const closeSubagent = (): void => {
    setOpenSubagent(null);
  };
  const quoteChange = (text: string): void => {
    setDraft((now) => ({ ...now, text: withQuote(now.text, text) }));
    setPage(SessionPage.Chat);
  };
  // Esc lets go of the highlight Why? left in the conversation, and that is all it does.
  const highlighted = why !== null;
  const clearWhy = (): void => {
    setWhy(null);
  };
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    if (highlighted && !event.defaultPrevented && !escapeIsTaken(event) && !escapeHasOwner(event)) {
      event.preventDefault();
      clearWhy();
      return;
    }
    // The subagent's and the Changes drawers are dialogs that are not modal: Esc closes one wherever focus
    // is, before it can read as a layer that owns the key or as a Stop.
    if (
      (openSubagent !== null || changesOpen) &&
      !event.defaultPrevented &&
      !escapeHasOwner(event)
    ) {
      const others = [...document.querySelectorAll('[role="dialog"]')].some(
        (d) => d.getAttribute('aria-modal') !== 'false',
      );
      const popup = document.querySelector('[role="menu"], [aria-expanded="true"][aria-haspopup]');
      if (!others && popup === null) {
        event.preventDefault();
        if (openSubagent === null) closeChanges();
        else closeSubagent();
        return;
      }
    }
    if (!working) return;
    if (escapeIsTaken(event) || escapeHasOwner(event)) return;
    event.preventDefault();
    stopNow();
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      onEscape(event);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // What the builder acts on is said once, in the screen's polite region, without the focus moving: a
  // card that has just arrived, a reply that finished, a stop and a pause. Streaming text never is.
  const say = (event: SessionEvent): void => {
    onAnnounce?.(sessionAnnouncement(event));
  };
  const seenCards = useRef(open.length);
  useEffect(() => {
    if (open.length > seenCards.current) say({ kind: 'asks', label: caps.label });
    seenCards.current = open.length;
    // `say` only reads `onAnnounce`.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [open, caps.label, onAnnounce]);
  const lastState = useRef(conversation.state);
  useEffect(() => {
    const was = lastState.current;
    const now = conversation.state;
    lastState.current = now;
    if (was === now) return;
    if (now === 'ended_error') say({ kind: 'stopped' });
    else if (now === 'paused_account')
      say({
        kind: 'paused',
        resumes: conversation.pausedUntil === null ? null : clockTime(conversation.pausedUntil),
      });
    else if (IN_TURN_STATES.has(was) && (now === 'idle_warm' || now === 'idle_cold')) {
      const reply = items.findLast((item) => item.kind === 'agent_message');
      say({
        kind: 'replied',
        label: caps.label,
        text: reply?.kind === 'agent_message' ? reply.text : '',
      });
    }
    // The transition is read once per state change.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [conversation.state]);

  // The go-ahead is a message like any other.
  const allow = (call: ToolCallView): void => {
    void post({ ...EMPTY_DRAFT, text: `Go ahead: ${call.title}` }).catch((error: unknown) => {
      setSendError(error instanceof Error ? error.message : String(error));
    });
  };

  const drawn = chatEntries(
    itemEntries(items, live, {
      own: (item: ConversationItemDto) =>
        secondOpinionEntry(item, {
          rowTitle: (key) => {
            const rows = planView.data?.proposals ?? [];
            const row = rows.find((p) => p.key === key);
            if (row !== undefined) return proposalTitle(row);
            // A finding may name one task of a goal row.
            for (const goal of rows)
              if (goal.kind === 'goal')
                for (const task of goal.body.tasks) if (task.key === key) return task.title;
            return null;
          },
          onOpen: setOpinionId,
        }) ?? (planId === null ? undefined : planEventEntry(item, planId)),
      sendNow: () => {
        sendNow.mutate(chat.conversationId);
      },
      label: caps.label,
      receipts: caps.receipts,
      working,
      ahead: turnAhead(conversation),
      sending: sendNow.isPending,
      inTerminal,
      cards: [...(resolved.data?.items ?? []), ...open],
      openTask: (task) => {
        void openTask({ taskId: task.taskId, projectId: chat.projectId });
      },
    }),
    { chatId: chat.id, projectId: chat.projectId },
  );
  const { parent } = chat;
  // A start that was given something of the parent's says where that ends, once it has begun.
  const known =
    parent === null || parent.seq === null || parent.seq === 0
      ? []
      : [
          {
            kind: 'divider' as const,
            id: 'known-parent',
            text: `Knows “${parent.title}” up to here`,
            action: {
              label: 'Open',
              onClick: () => {
                openSession(parent.chatId).catch((error: unknown) => {
                  setSendError(error instanceof Error ? error.message : String(error));
                });
              },
            },
          },
        ];
  const entries = [
    ...known,
    ...withNestedCards(cardsAfterTheirTurns(drawn, items), items, nested, stateOf),
  ];
  const ended = conversation.state === 'ended_error';
  // A start that fails or a session that ends in error leaves the daemon's own notice as the last item; it
  // says why and is the warning. The "stopped" line after it is only the state, so it stays dim.
  const lastItem = items.at(-1);
  const failureId =
    ended &&
    lastItem?.kind === 'notice' &&
    lastItem.text !== COMPACTED_NOTICE &&
    lastItem.change === undefined &&
    lastItem.handedTo === undefined
      ? lastItem.id
      : null;
  const shown = ended
    ? [
        ...entries.map((entry) =>
          entry.kind === 'notice' && entry.id === failureId
            ? { ...entry, tone: 'error' as const }
            : entry,
        ),
        {
          kind: 'notice' as const,
          id: 'ended',
          text: 'The session stopped. Send a message to start it again.',
          tone: 'info' as const,
          // Off while a send is on its way, so a second press sends nothing.
          ...(send.isPending
            ? {}
            : {
                action: {
                  label: 'Continue',
                  onClick: () => {
                    // The same send as the composer's, so the message is the builder's own.
                    void post({ ...EMPTY_DRAFT, text: 'Continue' }).catch((error: unknown) => {
                      setSendError(error instanceof Error ? error.message : String(error));
                    });
                  },
                },
              }),
        },
      ]
    : entries;

  const find = useConversationFind(shown, input);
  useSessionKeys((key) => {
    if (key.kind !== 'find') return false;
    // A modal dialog keeps the keys to itself; a hover card's dialog is not one.
    if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return false;
    find.show();
    return true;
  });

  // What streams now, of the items not stored yet: a stored item or a finished call says nothing of now.
  const now = streamingOf(live, new Set(items.map((item) => item.id)));
  const streaming: Streaming = now.streaming;
  // Subagents that still run are always in sight; the rest behind the turn is a count on the working
  // line, folded until the builder asks.
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const inBackground = caps.backgroundTasks ? conversation.backgroundTasks : [];
  const agents = inBackground.filter((task) => task.kind === 'agent');
  const otherTasks = inBackground.filter((task) => task.kind !== 'agent');
  const subagentCalls = new Map(
    shown.flatMap((entry) =>
      entry.kind === 'tool' && entry.call.kind === 'subagent' && entry.call.run !== null
        ? [
            [
              entry.call.run.taskId,
              { callId: entry.call.id, startedAt: entry.call.startedAt },
            ] as const,
          ]
        : [],
    ),
  );
  const stoppingSubagent = stopSubagent.isPending ? stopSubagent.variables.taskId : null;
  const stopTask = (taskId: string): void => {
    stopSubagent.mutate({ conversationId: chat.conversationId, taskId });
  };
  const subagentControls = {
    // While a turn runs, or with an agent that lists no tasks, a stored run is all there is to go by.
    live: working || !caps.backgroundTasks ? null : new Set(inBackground.map((task) => task.id)),
    stop: stopTask,
    stopping: stoppingSubagent,
  };
  const { freshStart } = conversation;

  const phase = composerPhase({
    state: conversation.state,
    hasText: hasContent(draft),
    steer: caps.steer,
    project: project?.name ?? '',
    fresh: false,
    narrow,
    movingTo,
  });
  const reconnecting = daemon.kind === 'reconnecting';
  const disabledReason = reconnecting ? 'Reconnecting… your message stays here.' : null;

  const changeModel = (model: string | null, effort: Effort | null): void => {
    setModelRefusal(null);
    patch.mutate(
      { chatId: chat.id, model, effort },
      {
        onError: (error) => {
          setModelRefusal(error.message);
        },
      },
    );
  };

  const changeLimit = (contextLimit: ChatContextLimit): void => {
    setRefused(null);
    setLimit.mutate(
      { chatId: chat.id, contextLimit },
      {
        onError: (error) => {
          setRefused(error.message);
        },
      },
    );
  };

  const access = (
    <ChatAccessControl chat={chat} conversation={conversation} onFailed={setRefused} />
  );
  const contextRing = (
    <ContextRing
      percent={conversation.contextPct}
      makeup={conversation.contextMakeup}
      agent={caps.label}
      freshAt={conversation.freshAtPct}
      limit={{
        // The choice on its way shows at once; a refusal puts the chat's own back.
        value: (setLimit.isPending ? setLimit.variables.contextLimit : null) ?? chat.contextLimit,
        raises: caps.raisesContextWindow,
        ...(removed ? {} : { onChange: changeLimit }),
      }}
      more={conversation.costUsd === null ? [] : [`$${conversation.costUsd.toFixed(2)} so far`]}
      {...(freshStart === undefined || removed
        ? {}
        : {
            freshStart: {
              state: freshStart,
              pending: startFresh.isPending,
              onStart: () => {
                startFresh.mutate(chat.conversationId);
              },
            },
          })}
    />
  );
  const gitStep =
    work.data === undefined || removed ? null : (
      <GitStepButton
        chatId={chat.id}
        state={work.data}
        title={chat.title}
        turnRunning={working}
        onAsk={(text) =>
          post({ ...EMPTY_DRAFT, text }).then(
            () => undefined,
            (error: unknown) => {
              setRefused(error instanceof Error ? error.message : String(error));
            },
          )
        }
        onError={setRefused}
      />
    );

  // Under the composer, or under the line that stands in for it, so a sealed or removed session keeps it too.
  const strip = (
    <SessionStrip
      place={sessionPlace({
        projectName: project?.name ?? '',
        place,
        movingTo,
        state: work.data,
        checkoutBranch,
        terminalSince:
          takeover.data === undefined ? null : dayjs(takeover.data.since).format('HH:mm'),
        inTerminal,
      })}
      changes={
        offersChanges || changesOpen
          ? {
              totals: hasChanges ? totals : null,
              open: changesOpen,
              onToggle: toggleChanges,
            }
          : null
      }
      {...(offersPlan
        ? { plan: { open: planOpen, onToggle: togglePlan, pending: showPlan.isPending } }
        : {})}
      step={gitStep}
    />
  );

  const askForChanges = (text: string): void => {
    // A drawer or the phone's Plan page would cover the composer the draft lands in.
    if (listFirst) setPage(SessionPage.Chat);
    else if (!besidePlan) setPlanOpen(false);
    setDraft((now) => ({ ...now, text: now.text === '' ? text : `${now.text}\n${text}` }));
    // A closing drawer gives focus back to the Plan toggle as it unmounts; the composer takes it after.
    if (besidePlan && !listFirst) input.current?.focus();
    else
      requestAnimationFrame(() => {
        input.current?.focus();
      });
  };
  const showWhy = (row: ShapeProposalDto): void => {
    // A drawer or the phone's Plan page would cover the messages it points at.
    if (listFirst) setPage(SessionPage.Chat);
    else if (!besidePlan) setPlanOpen(false);
    setWhy((previous) => ({
      ids: row.sourceMessageIds,
      nonce: (previous?.nonce ?? 0) + 1,
    }));
  };
  const changesBody = (
    <ChangesPanel
      changes={changes}
      pullRequest={work.data?.pullRequest?.url ?? null}
      onQuote={quoteChange}
    />
  );
  const panelFiles = offersPlan ? { onFiles: bringFiles } : {};

  // The measured box keeps its width; this one gives the drawer's share of the surface up.
  const column = (
    <Box
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        paddingRight: changesOpen && !planOpen && width >= BESIDE_PX ? DRAWER_WIDTH : 0,
      }}
    >
      <SessionTitle
        chat={chat}
        conversation={conversation}
        switcherFor={switcherFor}
        projectPath={project?.repoPath ?? null}
        actions={{
          ...actions,
          // The phone has a page for the plan, and its switch is under the composer.
          ...(offersPlan && !listFirst ? { onTogglePlan: togglePlan, planOpen } : {}),
          ...(canAskOpinion ? { onSecondOpinion: askSecondOpinion } : {}),
        }}
        {...(renaming === undefined ? {} : { renaming })}
        {...(onRenamed === undefined ? {} : { onRenamed })}
        {...(openingTerminal === undefined ? {} : { openingTerminal })}
        {...(onTerminalAsked === undefined ? {} : { onTerminalAsked })}
        onTerminalUncopied={setUncopied}
      />
      <ConversationLayout
        label="Conversation"
        header={
          <>
            <JudgeLine judge={caps.judge} />
            {find.bar}
          </>
        }
        footer={
          <>
            {caps.plan ? (
              <TodoList
                steps={latestTodos(items)}
                working={working}
                cardWaiting={open.length > 0}
              />
            ) : null}
            <WorkingLine
              conversation={conversation}
              streaming={streaming}
              agentLabel={caps.label}
              // Esc stops the turn only when nothing before it takes the key (see the listener above).
              {...(why === null && !changesOpen && openSubagent === null && open.length === 0
                ? { stopKey: 'Esc' }
                : {})}
              background={
                otherTasks.length === 0 || open.length > 0 ? null : (
                  <BackgroundToggle
                    count={otherTasks.length}
                    open={backgroundOpen}
                    onToggle={() => {
                      setBackgroundOpen(!backgroundOpen);
                    }}
                  />
                )
              }
            />
            {/* A card that waits on the builder keeps the room. */}
            <RunningSubagents
              tasks={open.length === 0 ? agents : []}
              callOf={(taskId) => subagentCalls.get(taskId)}
              onOpen={setOpenSubagent}
              onStop={stopTask}
              stopping={stoppingSubagent}
            />
            <BackgroundTasks tasks={otherTasks} open={backgroundOpen && open.length === 0} />
            {freshStart === 'waiting' ? (
              <Text size="xs" c="dimmed" px="md" role="status">
                {FRESH_WAITS}
              </Text>
            ) : null}
            <PermissionRequest items={open} />
            {inTerminal ? (
              <TerminalBanner
                label={caps.label}
                since={takeover.data?.since ?? null}
                notes={takeover.data?.notes ?? []}
                onHandBack={() => {
                  setUncopied(null);
                  setLastCommand(null);
                  handBack.mutate(chat.conversationId);
                }}
                handingBack={handBack.isPending}
                onCopyCommand={() => {
                  takeoverCommand.mutate(chat.conversationId, {
                    onSuccess: ({ line }) => {
                      setLastCommand(line);
                      clipboard.copy(line);
                    },
                  });
                }}
                copied={clipboard.copied}
                line={uncopied ?? (clipboard.error === null ? null : lastCommand)}
                error={handBack.error?.message ?? takeoverCommand.error?.message ?? null}
              />
            ) : null}
            {waiting ? (
              <FolderWait holders={keeping} branch={checkoutBranch} onStop={stopNow} />
            ) : null}
            {asking && !removed && conversation.state !== 'sealed' ? (
              <WorkBar
                key={askedAt ?? 'asked'}
                agentLabel={caps.label}
                branch={checkoutBranch}
                state={work.data}
                pending={choose.isPending}
                settled={shownSettled}
                error={choose.error?.message ?? null}
                onHide={() => {
                  workChoice.hide();
                  focusComposer();
                }}
                onChoose={(next) => {
                  choose.mutate(
                    { chatId: chat.id, place: next },
                    {
                      onSuccess: (answer) => {
                        workChoice.settle(answer);
                        // The bar goes with the answer, and the focus it held goes to the composer.
                        focusComposer();
                      },
                    },
                  );
                }}
              />
            ) : null}
            {!asking && shownSettled !== null ? (
              <Text size="xs" c="dimmed" px="md" role="status">
                {settledWords(shownSettled)}
              </Text>
            ) : null}
            {refused === null ? null : (
              <Alert
                role="alert"
                color="red"
                mx="md"
                py={6}
                withCloseButton
                closeButtonLabel="Dismiss"
                onClose={() => {
                  setRefused(null);
                }}
              >
                {refused}
              </Alert>
            )}
            {conversation.state === 'sealed' ? (
              <>
                <HandedOffLine chat={chat} />
                <Box px="md">{strip}</Box>
              </>
            ) : removed ? (
              <>
                <Text size="sm" c="dimmed" px="md" py="md">
                  This project was removed from 10db.
                </Text>
                <Box px="md">{strip}</Box>
              </>
            ) : asks.length > 0 ? (
              <>
                <DockedAsk items={open} onStop={stopNow} agentLabel={caps.label} />
                {/* The card takes the composer's place, and Full Access is wanted most while it asks. */}
                <Group justify="space-between" wrap="nowrap" px="md">
                  {access}
                  {contextRing}
                </Group>
                <Box px="md">{strip}</Box>
              </>
            ) : (
              <Composer
                tidy={tidy}
                draft={draft}
                onDraft={(next) => {
                  setSendError(null);
                  setDraft(next);
                }}
                capabilities={caps}
                mentions={{
                  files: (q, signal) =>
                    fetchConversationFiles(client, chat.conversationId, q, signal),
                  commands: conversation.commands,
                }}
                phase={
                  planOpen && !planHasRows ? { ...phase, placeholder: PLANNING_PLACEHOLDER } : phase
                }
                disabledReason={disabledReason}
                error={sendError}
                inputRef={input}
                history={sentHistory(items)}
                modelControl={
                  <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
                    {caps.modelSwitch === 'none' || offered.length === 0 ? (
                      <Text size="xs" c="dimmed" truncate>
                        {named === null
                          ? caps.label
                          : nameOf(named, new Map((modelRows.data ?? []).map((r) => [r.model, r])))}
                      </Text>
                    ) : (
                      <ModelMenu
                        offered={offered}
                        default={models.data?.default ?? null}
                        picked={conversation.model}
                        effort={conversation.effort}
                        busy={working}
                        pending={patch.isPending}
                        error={modelRefusal}
                        onPick={changeModel}
                      />
                    )}
                    {access}
                  </Group>
                }
                reading={contextRing}
                {...(!offersPlan
                  ? {}
                  : {
                      uploads: {
                        onFiles: bringFiles,
                        pictures: planId === null ? 'message' : 'plan',
                        area: DROP_AREA,
                        refused: refusedFiles,
                        onDismiss: () => {
                          setRefusedFiles([]);
                        },
                      },
                    })}
                onSend={(d) => withWaitingFiles((files) => post(d, files))}
                {...(canNest(chat)
                  ? {
                      onSendNested: async (d: Draft) => {
                        const failure = await sendNested(d);
                        if (failure === null) onAnnounce?.('Sent to a new nested session.');
                        else setSendError(failure);
                      },
                    }
                  : {})}
                onStop={stopNow}
                onRedo={(d) =>
                  withWaitingFiles((files) =>
                    redo.mutateAsync({
                      conversationId: chat.conversationId,
                      text: d.text,
                      mentions: d.mentions,
                      pictures: d.pictures,
                      fileIds: files.map((file) => file.id),
                    }),
                  )
                }
                {...(offersPlan ? { onShiftTab: togglePlan } : {})}
                notes={
                  <>
                    <AttachedChips files={attached} onDetach={detach} />
                    {strip}
                  </>
                }
              />
            )}
          </>
        }
      >
        {loading ? (
          <Box px="md" pt="md">
            <PageLoading shape={PageLoadingShape.Lines} label="Loading the conversation" />
          </Box>
        ) : null}
        <ConversationList
          entries={shown}
          highlight={why}
          loadFull={loadFull}
          onAllow={allow}
          agentLabel={caps.label}
          busy={streaming !== null}
          find={find.target}
          working={working}
        />
      </ConversationLayout>
    </Box>
  );

  return (
    <SubagentControlsProvider value={subagentControls}>
      <Box
        ref={sizeRef}
        style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'row' }}
      >
        {listFirst ? (
          <SessionPages
            page={page}
            onPage={setPage}
            planRows={offersPlan ? (planView.data?.proposals.length ?? 0) : null}
            plan={
              planId === null ? (
                <NoPlanYet
                  pending={showPlan.isPending}
                  onStart={() => {
                    togglePlan();
                    setPage(SessionPage.Chat);
                  }}
                />
              ) : (
                <PlanPanel
                  shapeId={planId}
                  onWhy={showWhy}
                  onAskForChanges={askForChanges}
                  {...panelFiles}
                />
              )
            }
            changed={offersChanges ? (totals ?? { added: 0, removed: 0 }) : null}
            changes={changesBody}
          >
            {column}
          </SessionPages>
        ) : (
          <PlanSide
            open={planOpen}
            width={width}
            shapeId={planId}
            onClose={() => {
              setPlanOpen(false);
            }}
            {...panelFiles}
            onAskForChanges={askForChanges}
            onWhy={showWhy}
            {...(changesOpen ? { changes: changesBody } : {})}
          >
            {column}
          </PlanSide>
        )}
        {shownOpinion === null || project === undefined ? null : (
          <SecondOpinionDialog
            key={shownOpinion.id}
            opinion={shownOpinion}
            projectId={chat.projectId}
            agent={caps.label}
            has={{ plan: planId !== null, diff: hasChanges }}
            onClose={() => {
              setOpinionId(null);
            }}
          />
        )}
        <ChangesDrawer
          opened={changesOpen && !planOpen && !listFirst}
          onClose={closeChanges}
          changes={changes}
          pullRequest={work.data?.pullRequest?.url ?? null}
          onQuote={quoteChange}
        />
        <SubagentDrawer
          callId={openSubagent}
          entries={shown}
          loadFull={loadFull}
          onClose={closeSubagent}
        />
      </Box>
    </SubagentControlsProvider>
  );
}
