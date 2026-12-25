import type { ArchivePreviewDto, ArchiveRequest, ChatId, ProjectId } from '@10db/contracts';
import { useEffect, useRef, useState } from 'react';
import { useArchiveChat, usePatchChat, useUnarchiveChat } from '../../daemon/chat-queries';
import { closedTabs, type ClosedChat } from './closed-tabs';
import { unfoldedRows, type PanelRow } from './panel-order';
import { freshHolds } from './session-drafts';

export interface SessionClosing {
  /** Every row, in the panel's order, those inside a folded session too. */
  readonly rows: readonly PanelRow[];
  /** The keys of the folded sessions. */
  readonly folded: ReadonlySet<string>;
  readonly selected: PanelRow | null;
  /** The key the address names, which stays the builder's choice while its row is leaving the list. */
  readonly addressed: string | null;
  /** The number of sessions open, which bounds where a reopened one can go. */
  readonly chatCount: number;
  readonly onSelect: (row: PanelRow) => void;
  /** The row left and no other is left to select: the screen opens a fresh tab in its place. */
  readonly onNoneLeft: (gone: PanelRow) => void;
  /** A reopened session is the one to show. */
  readonly onOpenChat: (chatId: ChatId, projectId: ProjectId) => void;
  readonly removeFresh: (id: string) => void;
}

type ChatRow = PanelRow & { readonly kind: 'chat' };

/** What moving off a row reads: the panel as it stands, and how to leave it. */
type Place = Pick<SessionClosing, 'rows' | 'folded' | 'onSelect' | 'onNoneLeft'> & {
  readonly selectedKey: string | null;
};

/** An archive the daemon held back, with what it would delete. */
interface Confirmation {
  readonly row: ChatRow;
  readonly preview: ArchivePreviewDto;
}

/**
 * Closing, archiving and reopening (sessions spec §6.4). A close stops nothing on the daemon: the row leaves
 * the panel and goes on the closed stack, and a warm session stays warm.
 */
export function useSessionClosing({
  rows,
  folded,
  selected,
  addressed,
  chatCount,
  onSelect,
  onNoneLeft,
  onOpenChat,
  removeFresh,
}: SessionClosing) {
  const patch = usePatchChat();
  const archive = useArchiveChat();
  const unarchive = useUnarchiveChat();
  const [notice, setNotice] = useState<string | null>(null);
  // What archiving would delete, which the daemon named and the builder has yet to confirm: asked one at a time.
  const [waiting, setWaiting] = useState<readonly Confirmation[]>([]);
  const confirming = waiting[0] ?? null;
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  // An archive answers after the builder may have moved on; null once the screen is gone.
  const latest = useRef<Place | null>(null);
  useEffect(() => {
    latest.current = { rows, folded, selectedKey: addressed, onSelect, onNoneLeft };
    return () => {
      latest.current = null;
    };
  });

  /**
   * Focus moves to the row below, or above when the closed row was last; with no row left, `onNoneLeft`. A row inside
   * a folded session is passed over, but the closed row's own come out as it goes. A fresh tab that was to be nested
   * goes back to the session it was opened from, and one is moved to only when it alone is left and holds something.
   */
  const moveFrom = (row: PanelRow, at: Place): void => {
    if (row.key !== at.selectedKey) return;
    const around = unfoldedRows(
      at.rows,
      new Set([...at.folded].filter((key) => key !== row.key)),
      row.key,
    ).filter((r) => r.key === row.key || r.kind === 'chat' || r.tab.parent === null);
    const index = around.findIndex((r) => r.key === row.key);
    const from = row.kind === 'fresh' ? (row.tab.parent?.chatId ?? null) : null;
    const next =
      at.rows.find((r) => r.kind === 'chat' && r.chat.id === from) ??
      around[index + 1] ??
      around[index - 1] ??
      at.rows.find((r) => r.kind === 'fresh' && r.key !== row.key && freshHolds(r.tab.id));
    if (next === undefined) at.onNoneLeft(row);
    else at.onSelect(next);
  };

  const remember = (row: ChatRow, archived: boolean): void => {
    closedTabs.push({
      chatId: row.chat.id,
      projectId: row.chat.projectId,
      title: row.chat.title,
      position: row.chat.tabPosition ?? 0,
      ...(archived ? { archived: true } : {}),
    });
  };

  const close = (row: PanelRow): void => {
    setNotice(null);
    if (row.kind === 'chat') {
      remember(row, false);
      patch.mutate({ chatId: row.chat.id, tabPosition: null });
    } else removeFresh(row.tab.id);
    moveFrom(row, { rows, folded, selectedKey: selected?.key ?? null, onSelect, onNoneLeft });
  };

  /** Takes a session's confirmation out of the queue, or puts `preview` in its place. */
  const ask = (row: ChatRow, preview: ArchivePreviewDto | null): void => {
    setWaiting((held) => {
      const at = held.findIndex((c) => c.row.key === row.key);
      const next = held.filter((c) => c.row.key !== row.key);
      if (preview !== null) next.splice(at === -1 ? next.length : at, 0, { row, preview });
      return next;
    });
  };

  // Each call is awaited by itself: a mutation's callbacks are dropped when the next one starts.
  const sendArchive = async (row: ChatRow, request?: ArchiveRequest): Promise<void> => {
    setSending((held) => new Set(held).add(row.key));
    try {
      const answer = await archive.mutateAsync({
        chatId: row.chat.id,
        ...(request === undefined ? {} : { request }),
      });
      if (!answer.archived) {
        ask(row, answer.preview);
        return;
      }
      ask(row, null);
      remember(row, true);
      const now = latest.current;
      if (now === null) return;
      // The rows as they were asked from, less any that has left since.
      const open = new Set(now.rows.map((r) => r.key));
      moveFrom(row, { ...now, rows: rows.filter((r) => r.key === row.key || open.has(r.key)) });
    } catch (error) {
      ask(row, null);
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setSending((held) => new Set([...held].filter((key) => key !== row.key)));
    }
  };

  /**
   * Archives a session. Files the worktree holds that are saved nowhere else make the daemon answer with
   * them first; the builder confirms, and the lists sent back are the ones that were shown, so files that
   * appeared since ask again.
   */
  const archiveRow = (row: PanelRow, request?: ArchiveRequest): void => {
    if (row.kind !== 'chat') return;
    setNotice(null);
    void sendArchive(row, request);
  };

  /** Puts a closed session back at the place it held, clamped to the open ones; an archived one comes back first. */
  const reopen = async (entry: ClosedChat): Promise<void> => {
    setNotice(null);
    try {
      if (entry.archived === true) await unarchive.mutateAsync(entry.chatId);
      const chat = await patch.mutateAsync({
        chatId: entry.chatId,
        tabPosition: Math.min(entry.position, chatCount),
      });
      closedTabs.take(entry.chatId);
      onOpenChat(chat.id, chat.projectId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  /** ⌘⇧T: the last closed session; false when none is left. */
  const reopenLast = (): boolean => {
    const entry = closedTabs.list()[0];
    if (entry === undefined) return false;
    void reopen(entry);
    return true;
  };

  return {
    close,
    archiveRow,
    confirming,
    cancelArchive: () => {
      setWaiting((held) => held.slice(1));
    },
    archiving: confirming !== null && sending.has(confirming.row.key),
    reopen,
    reopenLast,
    notice,
    setNotice,
  };
}
