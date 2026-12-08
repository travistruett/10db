import { useSyncExternalStore } from 'react';

// Whether the builder opened or closed a session's Plan panel, kept for the window as Changes' choice is.
// The panel opens by itself once, when the plan gets its first proposal row (`firstRow`); an explicit open (the
// Plan Tasks switch, ⌘⇧N, Plan from a Document) sets the choice at once. After either the builder's choice
// stands, so closing it keeps it closed. The Sessions screen reads it too: an open panel folds the sessions
// list to the rail.

const chosen = new Map<string, boolean>();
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
  /** The plan has its first proposal row: opens the panel unless the builder already chose. */
  firstRow: (key: string): void => {
    if (chosen.has(key)) return;
    chosen.set(key, true);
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
 * Whether the panel is open for `key`: the builder's choice, else whether the daemon has Planning on for the
 * session (`planning`, false without a plan).
 */
export function usePlanOpen(key: string | null, hasPlan: boolean, planning = false): boolean {
  return useSyncExternalStore(planChoice.subscribe, () =>
    key === null || !hasPlan ? false : (planChoice.get(key) ?? planning),
  );
}
