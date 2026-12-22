import type { ChatDto, ChatId, ProjectId } from '@10db/contracts';
import { draftKey } from './session-drafts';
import type { FreshTab } from './fresh-tabs';

/** One row of the panel: a session, or a fresh tab that is not a session until its first message. */
export type PanelRow =
  | {
      readonly kind: 'chat';
      readonly key: string;
      readonly chat: ChatDto;
      /** The keys of the rows it hangs under, nearest first; empty for one at its project's top level. */
      readonly under: readonly string[];
    }
  | { readonly kind: 'fresh'; readonly key: string; readonly tab: FreshTab };

export interface PanelGroup {
  readonly projectId: ProjectId;
  readonly rows: readonly PanelRow[];
}

export function panelRowProject(row: PanelRow): ProjectId {
  return row.kind === 'chat' ? row.chat.projectId : row.tab.projectId;
}

/**
 * A project's open sessions as a tree, each followed by those nested in it, siblings by their place. One whose
 * parent is closed hangs under the nearest session above it that is open, so none leaves the list with another.
 */
function chatRows(chats: readonly ChatDto[]): readonly PanelRow[] {
  const open = new Set(chats.map((chat) => chat.id));
  const holder = ({ parent }: ChatDto): ChatId | null =>
    parent === null
      ? null
      : ([parent.chatId, ...parent.above].find((chatId) => open.has(chatId)) ?? null);
  const placed = chats.toSorted((a, b) => (a.tabPosition ?? 0) - (b.tabPosition ?? 0));
  const below = (id: ChatId | null, under: readonly string[]): PanelRow[] =>
    placed
      .filter((chat) => holder(chat) === id)
      .flatMap((chat): PanelRow[] => {
        const key = draftKey.chat(chat.id);
        return [{ kind: 'chat', key, chat, under }, ...below(chat.id, [key, ...under])];
      });
  return below(null, []);
}

/**
 * The panel's groups: projects in the project list's order (the selected one is never moved, so ⌘1-9 stay
 * put), and within one the fresh rows first, then its sessions as a tree. A project that is gone from the
 * list but still has sessions follows the listed ones.
 */
export function panelGroups(
  projects: readonly { readonly id: ProjectId }[],
  chats: readonly ChatDto[],
  fresh: readonly FreshTab[],
): readonly PanelGroup[] {
  const known = new Set(projects.map((p) => p.id));
  const orphans = [...chats.map((c) => c.projectId), ...fresh.map((t) => t.projectId)].filter(
    (id, i, all) => !known.has(id) && all.indexOf(id) === i,
  );
  const ids = [...projects.map((p) => p.id), ...orphans];
  return ids.flatMap((projectId): PanelGroup[] => {
    const rows: PanelRow[] = [
      ...fresh
        .filter((t) => t.projectId === projectId)
        .sort((a, b) => a.position - b.position)
        .map((tab): PanelRow => ({ kind: 'fresh', key: draftKey.fresh(tab.id), tab })),
      ...chatRows(chats.filter((c) => c.projectId === projectId)),
    ];
    return rows.length === 0 ? [] : [{ projectId, rows }];
  });
}

/** Every row in the panel's order, those inside a folded session too: what ⌘J walks. */
export function panelOrder(groups: readonly PanelGroup[]): readonly PanelRow[] {
  return groups.flatMap((g) => g.rows);
}

/**
 * The rows a panel with these sessions folded still shows: what ⌘1-9, ⌘⇧[ ] and ⌃Tab walk. The selected one stays,
 * as it does in a folded project, so the session on screen is always in the list.
 */
export function unfoldedRows(
  rows: readonly PanelRow[],
  folded: ReadonlySet<string>,
  selected: string | null,
): readonly PanelRow[] {
  return rows.filter(
    (row) =>
      row.kind === 'fresh' || row.key === selected || !row.under.some((key) => folded.has(key)),
  );
}

/** The rows nested in the row `key`, at any level. */
export function rowsInside(rows: readonly PanelRow[], key: string): readonly PanelRow[] {
  return rows.filter((row) => row.kind === 'chat' && row.under.includes(key));
}

/**
 * Where a new session goes in the open sessions: the top of its project, which is the place of that
 * project's first open session, or the end when it has none. The daemon moves the ones at or after it right.
 */
export function topPosition(chats: readonly ChatDto[], projectId: ProjectId): number {
  const places = chats
    .filter((c) => c.projectId === projectId && c.tabPosition !== null)
    .map((c) => c.tabPosition ?? 0);
  return places.length === 0 ? chats.length : Math.min(...places);
}

/**
 * What dropping the row `active` on the row `over` asks of the daemon: the dragged session takes the
 * dropped-on one's place. A row moves among the sessions beside it, in its project and under the same parent; a
 * row deeper in stands for the one beside the dragged row that holds it. A fresh row has no place to take or give.
 */
export function dropTarget(
  rows: readonly PanelRow[],
  active: string,
  over: string,
): { readonly chat: ChatDto; readonly position: number } | null {
  if (active === over) return null;
  const moved = rows.find((r) => r.key === active);
  const dropped = rows.find((r) => r.key === over);
  if (moved?.kind !== 'chat' || dropped?.kind !== 'chat') return null;
  if (moved.chat.projectId !== dropped.chat.projectId) return null;
  const beside = [over, ...dropped.under].at(-1 - moved.under.length);
  const target = rows.find((r) => r.key === beside);
  if (target?.kind !== 'chat' || target.key === moved.key) return null;
  if (target.under[0] !== moved.under[0]) return null;
  return { chat: moved.chat, position: target.chat.tabPosition ?? 0 };
}
