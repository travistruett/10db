/** The listeners of one small store: `subscribe` for `useSyncExternalStore`, `notify` after a change. */
export function createListeners(): {
  readonly subscribe: (listener: () => void) => () => void;
  readonly notify: () => void;
} {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify: () => {
      for (const listener of listeners) listener();
    },
  };
}
