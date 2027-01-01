import { ConversationState, type ChatDto, type ChatId, type ProjectId } from '@10db/contracts';
import { IconMessageOff } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { Box, Button, Group, Modal, Paper, Text } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArchiveConfirm } from './archive-confirm';
import { useChat, useOpenChats, usePatchChat, useUnarchiveChat } from '../../daemon/chat-queries';
import { useChatWork } from '../../daemon/chat-work-queries';
import { useInbox } from '../../daemon/queries';
import { Announcer } from '../../conversation/announcer';
import { DictationProject } from '../../conversation/dictated-field';
import { readCollapsed, SESSIONS_FOLDED_KEY, writeCollapsed } from '../../shell/collapsed-projects';
import { EmptyState } from '../../shell/empty-state';
import { useFrameSlots } from '../../shell/frame-slots';
import { TitleRow } from '../../shell/title-row';
import { useSelectedProject } from '../../shell/selected-project';
import { ChatTab } from './chat-tab';
import { FreshTab } from './fresh-tab';
import {
  openFreshTab,
  openNestedTab,
  readFreshTabs,
  removeFreshTab,
  setFreshKnows,
  setFreshPlan,
  setFreshModel,
  setFreshProject,
  writeFreshTabs,
  type FreshTab as FreshTabState,
} from './fresh-tabs';
import { draftKey, freshHolds, sessionDrafts, type SendRequest } from './session-drafts';
import type { SessionsSearch } from './sessions-search';
import { closedTabs, useClosedTabs } from './closed-tabs';
import { usePlanOpen } from './plan/plan-choice';
import { useSessionClosing } from './use-session-closing';
import { openCardsByConversation } from './needs-you';
import {
  panelGroups,
  panelOrder,
  panelRowProject,
  topPosition,
  unfoldedRows,
  type PanelRow,
} from './panel-order';
import { canNest } from './nested';
import { ParentLink } from './parent-link';
import { rowState, type RowState } from './row-state';
import { markSeen, readSeen } from './seen';
import { sessionAnnouncement } from './session-announcements';
import { SessionSwitcher } from './session-switcher';
import { SessionsPanel } from './sessions-panel';
import { nextNeeding, targetIndex } from './session-keys';
import { chatInfo } from './tab-info';
import { needsYou } from './tab-state';
import { useSessionKeys } from './use-session-keys';
import { ModalActions } from '../../shell/modal-actions';

export interface SessionsViewProps {
  readonly search: SessionsSearch;
  readonly onSearch: (search: SessionsSearch, replace: boolean) => void;
}

/** The way back up from a fresh tab that is to be nested; nothing until its parent is read. */
function FreshParentLink({ chatId }: { readonly chatId: ChatId }) {
  const parent = useChat(chatId).data;
  return parent === undefined ? null : <ParentLink chatId={chatId} title={parent.title} />;
}

/**
 * Sessions (sessions spec §6): the panel of sessions by project, and the selected session or fresh tab in
 * the content. With nothing open it opens a fresh tab, so the screen is never blank.
 */
export function SessionsView({ search, onSearch }: SessionsViewProps) {
  const { projects, project: selectedProject, select } = useSelectedProject();
  const open = useOpenChats();
  const patch = usePatchChat();
  const unarchive = useUnarchiveChat();
  const navigate = useNavigate();
  // On the phone the list is a page of its own: nothing is picked, opened or moved to for the builder.
  const { listFirst } = useFrameSlots();
  // Sessions opens a kept tab plain, with its Planning switch off, unless the address asks for that tab (⌘⇧N, New
  // Goal) or it holds words or files the builder began planning with.
  const [fresh, setFresh] = useState<readonly FreshTabState[]>(() =>
    readFreshTabs().map((tab) =>
      tab.id === search.fresh || freshHolds(tab.id) ? tab : { ...tab, plan: false },
    ),
  );
  // The fresh tabs this screen has let go, which the storage still holds until its next write.
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  // The fresh tabs the builder closed, which a session still being made from one must find when it is done.
  const closedFresh = useRef(new Set<string>());
  const dropFresh = (id: string): void => {
    setDropped((held) => new Set(held).add(id));
    setFresh((tabsNow) => removeFreshTab(tabsNow, id));
  };
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [seen, setSeen] = useState(readSeen);
  const inbox = useInbox();
  useEffect(() => {
    writeFreshTabs(fresh);
  }, [fresh]);

  // ⌘T on another view writes a fresh tab and lands here on it; a tab this screen does not know yet is read in.
  if (
    search.fresh !== undefined &&
    !dropped.has(search.fresh) &&
    !fresh.some((t) => t.id === search.fresh)
  ) {
    const stored = readFreshTabs();
    if (stored.some((t) => t.id === search.fresh)) setFresh(stored);
  }

  const list = projects.data ?? [];
  // A fresh tab holds nothing yet, so one whose project is gone is dropped once the projects are known. It goes
  // through `dropped`, as a closed one does, so the URL's `?fresh=` cannot restore it from storage again.
  // One to be nested in a session that has closed goes too, unless it is on screen or holds words or files: only
  // that session's menu leads back to it, and opening the session again must find them.
  const chats = open.data ?? [];
  const orphans = fresh.filter(
    (tab) =>
      (projects.isSuccess && !list.some((p) => p.id === tab.projectId)) ||
      (open.isSuccess &&
        tab.parent !== null &&
        tab.id !== search.fresh &&
        !freshHolds(tab.id) &&
        !chats.some((chat) => chat.id === tab.parent?.chatId)),
  );
  if (orphans.length > 0) {
    setDropped((held) => new Set([...held, ...orphans.map((tab) => tab.id)]));
    setFresh(fresh.filter((tab) => !orphans.includes(tab)));
  }
  const groups = panelGroups(list, chats, fresh);
  const rows = panelOrder(groups);
  const loaded = open.isSuccess && projects.isSuccess;

  // The screen is never blank: with nothing open, a fresh tab opens.
  if (loaded && rows.length === 0 && !listFirst) {
    const made = openFreshTab(fresh, list, selectedProject?.id ?? null, -1);
    if (made !== null) setFresh(made.tabs);
  }

  const wanted =
    search.chat !== undefined
      ? draftKey.chat(search.chat)
      : search.fresh !== undefined
        ? draftKey.fresh(search.fresh)
        : null;
  // With no address, Sessions opens on the first session that leaves its list in place: an open Plan panel folds
  // the list, and a builder coming back to Sessions must find it.
  const hasPlan = (row: PanelRow): boolean =>
    row.kind === 'chat' ? row.chat.planId !== null : row.tab.plan;
  const toNest = (row: PanelRow): boolean => row.kind === 'fresh' && row.tab.parent !== null;
  const selected =
    rows.find((r) => r.key === wanted) ??
    (listFirst ? null : (rows.find((r) => !hasPlan(r) && !toNest(r)) ?? rows[0] ?? null));
  // On the phone an address can name a session that has been closed since, from the Mac or an old link.
  const notOpen = listFirst && loaded && !open.isFetching && wanted !== null && selected === null;
  // The session the fallback chose goes into the address, so turning its Plan on cannot move the screen to another.
  const fallbackChat = wanted === null && selected?.kind === 'chat' ? selected.chat.id : null;
  const fallbackFresh = wanted === null && selected?.kind === 'fresh' ? selected.tab.id : null;
  useEffect(() => {
    if (fallbackChat !== null) onSearch({ chat: fallbackChat }, true);
    else if (fallbackFresh !== null) onSearch({ fresh: fallbackFresh }, true);
  }, [fallbackChat, fallbackFresh, onSearch]);
  // An open Plan panel folds the sessions list to the rail: the frame draws a panel only while a view gives it one.
  const planFolded = usePlanOpen(
    selected === null ? null : selected.kind === 'chat' ? selected.chat.id : selected.tab.id,
    selected !== null && hasPlan(selected),
    selected?.kind === 'chat' && selected.chat.planning,
  );

  // A session is seen while it is selected and the window has focus.
  const selectedChat = selected?.kind === 'chat' ? selected.chat : null;
  const lastReplyAt = selectedChat?.lastReplyAt ?? null;
  useEffect(() => {
    if (selectedChat === null || lastReplyAt === null) return;
    const look = (): void => {
      if (document.hasFocus()) setSeen(markSeen(selectedChat.id, new Date().toISOString()));
    };
    look();
    window.addEventListener('focus', look);
    return () => {
      window.removeEventListener('focus', look);
    };
  }, [selectedChat, lastReplyAt]);

  // The pull request's state is read for the session on screen alone; the others' marks leave it out.
  const work = useChatWork(selectedChat?.id ?? null).data;
  const pullRequest = work?.pullRequest ?? null;
  const cards = openCardsByConversation(inbox.data ?? []);
  const infos = new Map(
    rows.flatMap((row) =>
      row.kind === 'chat' ? [[row.key, chatInfo(row.chat, cards, seen)]] : [],
    ),
  );
  const states = new Map<string, RowState>(
    rows.flatMap((row) => {
      const info = infos.get(row.key);
      if (row.kind !== 'chat' || info === undefined) return [];
      const mine = row.chat.id === selectedChat?.id ? pullRequest : null;
      return [
        [
          row.key,
          rowState(
            {
              tab: info.state,
              place: row.chat.work?.place ?? null,
              pullRequest: mine === null ? null : mine.merged ? 'merged' : 'open',
              planWaiting: row.chat.planWaiting,
              subagents: row.chat.conversation.backgroundTasks.filter(
                (task) => task.kind === 'agent',
              ).length,
            },
            info.detail,
          ),
        ],
      ];
    }),
  );

  const [folded, setFolded] = useState(() => readCollapsed(SESSIONS_FOLDED_KEY));
  useEffect(() => {
    writeCollapsed(SESSIONS_FOLDED_KEY, folded);
  }, [folded]);

  const select_ = (row: PanelRow): void => {
    if (row.kind === 'chat') {
      // Going to a session inside a folded one unfolds the way to it.
      if (row.key !== selected?.key && row.under.some((key) => folded.has(key)))
        setFolded((now) => new Set([...now].filter((key) => !row.under.includes(key))));
      onSearch({ chat: row.chat.id }, false);
    } else {
      onSearch({ fresh: row.tab.id }, false);
    }
  };

  /** A new session starts where the builder is reading: the row's project while it still exists, else the rail's. */
  const readingProject = (row: PanelRow | null): ProjectId | null => {
    const reading = row === null ? null : panelRowProject(row);
    return list.some((p) => p.id === reading) ? reading : (selectedProject?.id ?? null);
  };

  /**
   * The session on screen left and nothing else is left to show: a fresh tab opens where it was read, and the
   * address takes it. It is set here, on the removal, rather than when the list comes up empty: a chat just made
   * or reopened is not in the list until it is fetched, and an empty list would take the address from it.
   */
  const openFreshAfter = (gone: PanelRow): void => {
    if (listFirst) {
      onSearch({}, true);
      return;
    }
    const made = openFreshTab(
      gone.kind === 'fresh' ? removeFreshTab(fresh, gone.tab.id) : fresh,
      list,
      readingProject(gone),
      -1,
    );
    if (made === null) return;
    setFresh(made.tabs);
    onSearch({ fresh: made.opened.id }, true);
  };

  const closing = useSessionClosing({
    rows,
    folded,
    selected,
    addressed: wanted ?? selected?.key ?? null,
    chatCount: chats.length,
    onSelect: (row) => {
      if (listFirst) onSearch({}, true);
      else select_(row);
    },
    onNoneLeft: openFreshAfter,
    onOpenChat: (chatId) => {
      onSearch({ chat: chatId }, false);
    },
    removeFresh: (id) => {
      closedFresh.current.add(id);
      dropFresh(id);
    },
  });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [terminalFor, setTerminalFor] = useState<string | null>(null);
  // Archiving a session in the builder's terminal asks first: it ends the takeover.
  const [endingTakeover, setEndingTakeover] = useState<PanelRow | null>(null);
  const askArchive = (row: PanelRow): void => {
    if (row.kind === 'chat' && row.chat.conversation.state === ConversationState.TakenOver)
      setEndingTakeover(row);
    else closing.archiveRow(row);
  };
  const closed = useClosedTabs();

  const newTab = (plan = false): void => {
    const made = openFreshTab(fresh, list, readingProject(selected), -1, undefined, plan);
    if (made === null) return;
    setFresh(made.tabs);
    onSearch({ fresh: made.opened.id }, false);
  };

  /** A fresh tab that asks what the session to nest in `chat` should know. */
  const nestIn = (chat: ChatDto): void => {
    const made = openNestedTab(fresh, chat);
    setFresh(made.tabs);
    onSearch({ fresh: made.opened.id }, false);
  };

  /** The chat takes the fresh tab's place; its draft, and a send asked for, go with it. */
  const chatMade = (tab: FreshTabState, chat: ChatDto, send: SendRequest | null): void => {
    if (closedFresh.current.delete(tab.id)) {
      // The tab was closed while its session was being made: the session finishes, then closes, so
      // Recently closed holds it.
      sessionDrafts.move(draftKey.fresh(tab.id), draftKey.chat(chat.id));
      if (send !== null) sessionDrafts.requestSend(draftKey.chat(chat.id), send);
      closedTabs.push({
        chatId: chat.id,
        projectId: chat.projectId,
        title: chat.title,
        position: chat.tabPosition ?? 0,
      });
      patch.mutate({ chatId: chat.id, tabPosition: null });
      return;
    }
    sessionDrafts.move(draftKey.fresh(tab.id), draftKey.chat(chat.id));
    if (send !== null) sessionDrafts.requestSend(draftKey.chat(chat.id), send);
    dropFresh(tab.id);
    onSearch({ chat: chat.id }, true);
  };

  /** A session that is not open comes back, at the top of its project, and opens. */
  const bringBack = async (chat: ChatDto): Promise<void> => {
    if (chat.archivedAt !== null) await unarchive.mutateAsync(chat.id);
    if (chat.tabPosition === null || chat.archivedAt !== null)
      await patch.mutateAsync({ chatId: chat.id, tabPosition: topPosition(chats, chat.projectId) });
    // It is open again, so Recently closed no longer lists it.
    closedTabs.take(chat.id);
  };

  /** A session the panel's search found opens where it is, whether it was open, closed or archived. */
  const openFound = async (chat: ChatDto): Promise<void> => {
    closing.setNotice(null);
    try {
      await bringBack(chat);
    } catch (error) {
      // The search has cleared by now, so the refusal is said where an archive's is.
      closing.setNotice(error instanceof Error ? error.message : String(error));
      return;
    }
    onSearch({ chat: chat.id }, false);
  };

  const makeTask = (row: PanelRow): void => {
    if (row.kind !== 'chat') return;
    // The Board files in the selected project, which a right-click on another project's row left alone.
    select(row.chat.projectId);
    void navigate({ to: '/board', search: { newTask: row.chat.title } });
  };

  // Another session that has just begun to need the builder is said once; the open one says its own cards.
  const needingNow = rows.flatMap((row) =>
    needsYou(infos.get(row.key)?.state ?? 'idle') ? [row.key] : [],
  );
  const needingBefore = useRef<ReadonlySet<string> | null>(null);
  const needingKey = needingNow.join('|');
  useEffect(() => {
    const before = needingBefore.current;
    needingBefore.current = new Set(needingNow);
    if (before === null) return;
    for (const row of rows) {
      if (row.kind !== 'chat' || row.key === selected?.key) continue;
      if (!needingNow.includes(row.key) || before.has(row.key)) continue;
      setAnnouncement(
        sessionAnnouncement({
          kind: 'needs_you',
          title: row.chat.title,
          project: list.find((p) => p.id === row.chat.projectId)?.name ?? '',
        }),
      );
    }
    // Read once per change in who needs the builder.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [needingKey]);

  useSessionKeys((key) => {
    // The panel lists sessions only, so the keys walk those: a fresh tab is on none of them, and ⌘⇧[ from it
    // goes to the last.
    const all = rows.filter((r) => r.kind === 'chat');
    const listed = unfoldedRows(all, folded, selected?.key ?? null);
    const at = listed.findIndex((r) => r.key === selected?.key);
    switch (key.kind) {
      case 'new':
        newTab();
        return true;
      case 'new_plan':
        newTab(true);
        return true;
      case 'close':
        if (selected === null) return false;
        closing.close(selected);
        return true;
      case 'reopen':
        return closing.reopenLast();
      case 'next_needing': {
        // One inside a folded session is found too.
        const next = nextNeeding(
          all.map((row) => needsYou(infos.get(row.key)?.state ?? 'idle')),
          all.findIndex((r) => r.key === selected?.key),
        );
        const row = next === null ? undefined : all[next];
        if (row !== undefined) select_(row);
        return true;
      }
      case 'go':
      case 'last':
      case 'prev':
      case 'next': {
        const index = targetIndex(key, key.kind === 'prev' ? Math.max(at, 0) : at, listed.length);
        const row = index === null ? undefined : listed[index];
        if (row !== undefined) select_(row);
        return true;
      }
      // The selected session hears these.
      case 'changes':
      case 'find':
      case 'stop':
        return false;
    }
  });

  const switcherFor = (label: string): ReactNode => (
    <SessionSwitcher
      label={label}
      groups={groups}
      projects={list}
      closed={closed}
      selectedKey={selected?.key ?? null}
      onSelect={select_}
      onReopen={(entry) => {
        void closing.reopen(entry);
      }}
      onNew={() => {
        newTab();
      }}
    />
  );

  return (
    <Box style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Announcer message={announcement} label="Sessions announcements" />
      {planFolded && !listFirst ? null : (
        <SessionsPanel
          groups={groups}
          projects={list}
          selectedKey={selected?.key ?? null}
          states={states}
          folded={folded}
          onFold={(row, fold) => {
            setFolded((now) => {
              const next = new Set(now);
              if (fold) return next.add(row.key);
              next.delete(row.key);
              // The selected session is drawn inside a folded one too: showing what is in it opens the way to it.
              if (row.kind === 'chat') for (const key of row.under) next.delete(key);
              return next;
            });
          }}
          onNest={nestIn}
          onSelect={select_}
          onClose={closing.close}
          onNew={() => {
            newTab();
          }}
          onRename={(row) => {
            select_(row);
            if (row.kind === 'chat') setRenaming(row.chat.id);
          }}
          onArchive={askArchive}
          onOpenInTerminal={(row) => {
            select_(row);
            if (row.kind === 'chat') setTerminalFor(row.chat.id);
          }}
          onMakeTask={makeTask}
          onReorder={(chat, position) => {
            patch.mutate({ chatId: chat.id, tabPosition: position });
          }}
          onOpenFound={(chat) => {
            void openFound(chat);
          }}
        />
      )}
      <Modal
        opened={endingTakeover !== null}
        onClose={() => {
          setEndingTakeover(null);
        }}
        title="End Takeover and Archive?"
        centered
      >
        <Text size="sm">
          This chat is in your terminal. Archiving ends the takeover and closes the chat. What you
          did in the terminal stays in the agent&apos;s own session.
        </Text>
        <ModalActions>
          <Button
            variant="subtle"
            onClick={() => {
              setEndingTakeover(null);
            }}
          >
            Cancel
          </Button>
          <Button
            data-autofocus
            onClick={() => {
              if (endingTakeover !== null) closing.archiveRow(endingTakeover);
              setEndingTakeover(null);
            }}
          >
            End Takeover and Archive
          </Button>
        </ModalActions>
      </Modal>
      <ArchiveConfirm
        preview={closing.confirming?.preview ?? null}
        pending={closing.archiving}
        onCancel={closing.cancelArchive}
        onConfirm={(preview) => {
          if (closing.confirming === null) return;
          closing.archiveRow(closing.confirming.row, {
            uncommitted: preview.uncommitted,
            ignored: preview.ignored,
          });
        }}
      />
      {selected?.kind !== 'fresh' ? null : selected.tab.parent === null ? (
        <TitleRow title={switcherFor('New Session')} />
      ) : (
        <TitleRow
          title={
            <>
              <FreshParentLink chatId={selected.tab.parent.chatId} />
              {switcherFor('New Nested Session')}
            </>
          }
        />
      )}
      {closing.notice === null ? null : (
        <Paper role="status" withBorder px="sm" py={6} mx="md" mt="xs">
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm">{closing.notice}</Text>
            <Button
              size="compact-xs"
              variant="default"
              onClick={() => {
                closing.setNotice(null);
              }}
            >
              Dismiss
            </Button>
          </Group>
        </Paper>
      )}
      {notOpen ? (
        <Box p="md">
          <EmptyState
            icon={IconMessageOff}
            title="This session isn’t open"
            action={{
              label: 'Show Sessions',
              onClick: () => {
                onSearch({}, true);
              },
            }}
          >
            It was closed or archived. Search the list for it to open it again.
          </EmptyState>
        </Box>
      ) : null}
      {selected === null ? null : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {selected.kind === 'fresh' ? (
            <FreshTab
              key={selected.tab.id}
              tab={selected.tab}
              tabPosition={topPosition(chats, selected.tab.projectId)}
              projects={list}
              chats={chats}
              onPickUp={(chatId) => {
                onSearch({ chat: chatId }, false);
              }}
              onPlan={(on) => {
                setFresh((tabsNow) => setFreshPlan(tabsNow, selected.tab.id, on));
              }}
              onProject={(projectId) => {
                setFresh((tabsNow) => setFreshProject(tabsNow, selected.tab.id, projectId));
              }}
              onKnows={(knows) => {
                setFresh((tabsNow) => setFreshKnows(tabsNow, selected.tab.id, knows));
              }}
              onModel={(model, effort) => {
                setFresh((tabsNow) => setFreshModel(tabsNow, selected.tab.id, model, effort));
              }}
              onChatMade={(chat, send) => {
                chatMade(selected.tab, chat, send);
              }}
            />
          ) : projects.isSuccess ? (
            <DictationProject value={selected.chat.projectId}>
              <ChatTab
                key={selected.chat.id}
                chat={selected.chat}
                project={list.find((p) => p.id === selected.chat.projectId)}
                onAnnounce={setAnnouncement}
                switcherFor={switcherFor}
                stateOf={(chat) => states.get(draftKey.chat(chat.id))}
                actions={{
                  ...(canNest(selected.chat) && list.some((p) => p.id === selected.chat.projectId)
                    ? {
                        onNest: () => {
                          nestIn(selected.chat);
                        },
                      }
                    : {}),
                  onArchive: () => {
                    askArchive(selected);
                  },
                  onClose: () => {
                    closing.close(selected);
                  },
                  onMakeTask: () => {
                    makeTask(selected);
                  },
                }}
                openingTerminal={terminalFor === selected.chat.id}
                onTerminalAsked={() => {
                  setTerminalFor(null);
                }}
                renaming={renaming === selected.chat.id}
                onRenamed={() => {
                  setRenaming(null);
                }}
              />
            </DictationProject>
          ) : null}
        </div>
      )}
    </Box>
  );
}
