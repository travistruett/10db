import { ChatId } from '@10db/contracts';
import { useSyncExternalStore } from 'react';
import { z } from 'zod';

// Which discussions the builder has hidden. Hiding only collapses the thread back to the ask box: the chat stays
// on its report or finding, and showing it again brings the same messages. Kept per window in `localStorage`;
// the read and the write are the only effects, each in try/catch.

export const HIDDEN_DISCUSSIONS_KEY = 'tendb.radar.discussion.hidden';

const Stored = z.array(ChatId);

/** Remembered ids stop growing here; the oldest fall off. */
const KEEP = 500;

let hidden: readonly ChatId[] | null = null;
const listeners = new Set<() => void>();

function read(): readonly ChatId[] {
  if (hidden !== null) return hidden;
  try {
    const raw = localStorage.getItem(HIDDEN_DISCUSSIONS_KEY);
    const parsed = raw === null ? null : Stored.safeParse(JSON.parse(raw));
    hidden = parsed?.success ? parsed.data : [];
  } catch {
    hidden = [];
  }
  return hidden;
}

function set(chatId: ChatId, hide: boolean): void {
  const rest = read().filter((id) => id !== chatId);
  hidden = hide ? [...rest, chatId].slice(-KEEP) : rest;
  try {
    localStorage.setItem(HIDDEN_DISCUSSIONS_KEY, JSON.stringify(hidden));
  } catch {
    // A window that can't store keeps the choice for as long as it is open.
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
  chatId: ChatId | null,
): readonly [boolean, (hide: boolean) => void] {
  const list = useSyncExternalStore(subscribe, read);
  return [
    chatId !== null && list.includes(chatId),
    (hide) => {
      if (chatId !== null) set(chatId, hide);
    },
  ];
}
