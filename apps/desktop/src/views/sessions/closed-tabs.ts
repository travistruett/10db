import { ChatId, ProjectId } from '@10db/contracts';
import { useSyncExternalStore } from 'react';
import { z } from 'zod';

// The last tabs the builder closed, newest first, each with the place it held (sessions UI spec §5.6):
// ⌘⇧T, All Tabs and the Inbox's Open Session reopen a tab where it was. Kept per window in
// `localStorage` (`tendb.sessions.closed`).

export const CLOSED_TABS_KEY = 'tendb.sessions.closed';

export const CLOSED_LIMIT = 5;

export const ClosedChat = z.object({
  chatId: ChatId,
  projectId: ProjectId,
  /** The title it had, for All Tabs. */
  title: z.string(),
  position: z.int().nonnegative(),
  /** The tab was archived, not only closed: reopening it unarchives it first. */
  archived: z.boolean().optional(),
});
export type ClosedChat = z.infer<typeof ClosedChat>;

/** `entry` on top of the stack; a tab already in it moves to the top, and only the newest five stay. */
export function pushClosed(stack: readonly ClosedChat[], entry: ClosedChat): readonly ClosedChat[] {
  return [entry, ...stack.filter((held) => held.chatId !== entry.chatId)].slice(0, CLOSED_LIMIT);
}

/** The entry for the chat `id`, wherever it sits, and the stack without it. */
export function takeClosed(
  stack: readonly ClosedChat[],
  id: string,
): { readonly entry: ClosedChat | null; readonly rest: readonly ClosedChat[] } {
  return {
    entry: stack.find((held) => held.chatId === id) ?? null,
    rest: stack.filter((held) => held.chatId !== id),
  };
}

/** A store that does not parse reads as empty; an entry that does not parse, as a task's tab once was, is dropped. */
export function parseClosed(raw: string | null): readonly ClosedChat[] {
  if (raw === null) return [];
  try {
    const parsed = z.array(z.unknown()).safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    const kept: ClosedChat[] = [];
    for (const item of parsed.data) {
      const entry = ClosedChat.safeParse(item);
      if (entry.success) kept.push(entry.data);
    }
    return kept.slice(0, CLOSED_LIMIT);
  } catch {
    return [];
  }
}

let held: readonly ClosedChat[] | null = null;
const listeners = new Set<() => void>();

function current(): readonly ClosedChat[] {
  held ??= parseClosed(localStorage.getItem(CLOSED_TABS_KEY));
  return held;
}

function replace(next: readonly ClosedChat[]): void {
  held = next;
  try {
    localStorage.setItem(CLOSED_TABS_KEY, JSON.stringify(next));
  } catch {
    // The stack is a convenience; nothing is lost but it.
  }
  for (const listener of listeners) listener();
}

/** The window's closed tabs: the store behind All Tabs, ⌘⇧T and the Inbox's Open Session. */
export const closedTabs = {
  list: current,
  push: (entry: ClosedChat): void => {
    replace(pushClosed(current(), entry));
  },
  take: (id: string): ClosedChat | null => {
    const { entry, rest } = takeClosed(current(), id);
    if (entry !== null) replace(rest);
    return entry;
  },
};

export function useClosedTabs(): readonly ClosedChat[] {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, current);
}
