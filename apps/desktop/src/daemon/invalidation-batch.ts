import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';

/**
 * How long events' invalidations are held and merged. A busy hour sends bursts of events that name the same
 * lists, and each list is built on the daemon's main thread, so a burst reads each list once at the window's
 * end. A builder's own action does not wait on it: its mutation invalidates what it changed itself. The wait
 * stays under a second so an event from elsewhere still shows promptly.
 */
export const INVALIDATION_WINDOW_MS = 750;

/** `wide` names every query `narrow` does: `['tasks']` covers `['tasks', 'one']`. */
function covers(wide: QueryKey, narrow: QueryKey): boolean {
  return wide.length <= narrow.length && hashKey(narrow.slice(0, wide.length)) === hashKey(wide);
}

export interface InvalidationBatch {
  /** Holds these keys until the window ends. The first held key starts the window; later ones join it. */
  readonly add: (keys: readonly QueryKey[]) => void;
  /** Drops what is held and stops the window. */
  readonly cancel: () => void;
}

/**
 * Invalidates each held query key once when the window since the first held key ends, so a burst of events
 * that name the same list refetches it once. The window is fixed, not restarted by later events, so a steady
 * stream still refreshes every window.
 */
export function createInvalidationBatch(
  queryClient: QueryClient,
  windowMs: number = INVALIDATION_WINDOW_MS,
): InvalidationBatch {
  const held = new Map<string, QueryKey>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush(): void {
    timer = undefined;
    const keys = [...held.values()];
    held.clear();
    // A key another held key covers is read again by that key's invalidation; a second call would cancel and
    // restart that fetch.
    for (const key of keys) {
      if (keys.some((other) => other !== key && covers(other, key))) continue;
      void queryClient.invalidateQueries({ queryKey: key });
    }
  }

  return {
    add(keys) {
      if (keys.length === 0) return;
      for (const key of keys) held.set(hashKey(key), key);
      timer ??= setTimeout(flush, windowMs);
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
      held.clear();
    },
  };
}
