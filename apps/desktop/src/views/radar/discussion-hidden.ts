import { useSyncExternalStore } from 'react';

// Which discussions the builder has hidden. Hiding only collapses the thread back to the ask box: the chat stays
// on its report or finding, and showing it again brings the same messages. Kept in localStorage, per chat.

const KEY = 'tendb.radar.discussion.hidden';
const listeners = new Set<() => void>();

function parse(raw: string): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

const snapshot = (): string => localStorage.getItem(KEY) ?? '[]';

function write(ids: readonly string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Storage is full or off: the choice lasts only until the next read.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the discussion in this chat is hidden, and a way to hide or show it. */
export function useDiscussionHidden(
  chatId: string | null,
): readonly [boolean, (hide: boolean) => void] {
  const raw = useSyncExternalStore(subscribe, snapshot);
  const hidden = chatId !== null && parse(raw).includes(chatId);
  return [
    hidden,
    (hide) => {
      if (chatId === null) return;
      const rest = parse(snapshot()).filter((id) => id !== chatId);
      write(hide ? [...rest, chatId] : rest);
    },
  ];
}
