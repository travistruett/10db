import { useSyncExternalStore } from 'react';

// Whether the builder opened or closed a session's Plan panel, kept for the window as Changes' choice is.
// A session whose plan has something to show opens it once, by itself; after that the builder's choice stands, so
// closing it keeps it closed. The Sessions screen reads it too: an open panel
// folds the sessions list to the rail.

const chosen = new Map<string, boolean>();
// Sessions whose plan has something to show, as the open session's tab reads it.
const shows = new Set<string>();
const listeners = new Set<() => void>();

const changed = (): void => {
  for (const listener of listeners) listener();
};

export const planChoice = {
  /** The builder's choice for the session, or null while they have made none. */
  get: (key: string): boolean | null => chosen.get(key) ?? null,
  set: (key: string, open: boolean): void => {
    chosen.set(key, open);
    changed();
  },
  /** The session's tab reports whether its plan has a heard item, a file or a proposal row. */
  hasSomething: (key: string, has: boolean): void => {
    if (shows.has(key) === has) return;
    if (has) shows.add(key);
    else shows.delete(key);
    changed();
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/**
 * Whether the panel is open for `key`: the builder's choice, else open once the session's plan has something to
 * show.
 */
export function usePlanOpen(key: string | null, hasPlan: boolean): boolean {
  return useSyncExternalStore(planChoice.subscribe, () =>
    key === null || !hasPlan ? false : (planChoice.get(key) ?? shows.has(key)),
  );
}
