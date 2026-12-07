import type { Clock } from '../clock';

/** The longest a judge that couldn't answer is left alone before it is asked again. */
export const FLOOR_BACKOFF_MS = 60_000;
/** The wait before trying again after a transient error with no Retry-After, doubled each try. */
export const RETRY_BACKOFF_MS = 1_000;

/**
 * What a call may do: ask freely; ask once, as the one probe after a window; or not ask at all, with why.
 */
export type BackoffTurn =
  | { readonly kind: 'free' }
  | { readonly kind: 'probe' }
  | { readonly kind: 'held'; readonly detail: string };

export interface Backoff {
  /** Takes a call's turn. After a window has passed, the first caller claims the probe and the rest stay held. */
  enter(key: string): BackoffTurn;
  /** Whether `key` is being left alone now. */
  isOpen(key: string): boolean;
  /** Leaves `key` alone for the wait its provider asked for, at most `FLOOR_BACKOFF_MS`, which is also the default. */
  open(key: string, detail: string, retryAfterMs: number | null): void;
  /** The provider can be asked again. */
  close(key: string): void;
  /** Gives up a probe that was stopped before it learned anything: the next caller claims it. */
  release(key: string): void;
}

/**
 * The providers being left alone after a rate limit or a server error outlasted a call's tries, shared by every
 * session so that together they make one request a window. Kept in memory: a restart asks again.
 */
export function createBackoff(clock: Clock): Backoff {
  const windows = new Map<string, { readonly until: number; readonly detail: string }>();
  const now = (): number => clock.now().getTime();
  const isOpen = (key: string): boolean => (windows.get(key)?.until ?? 0) > now();
  return {
    enter(key) {
      const window = windows.get(key);
      if (window === undefined) return { kind: 'free' };
      const leftMs = window.until - now();
      if (leftMs > 0)
        return {
          kind: 'held',
          detail: `${window.detail.replace(/\.$/, '')}; not asked again for ${String(Math.ceil(leftMs / 1000))} s`,
        };
      windows.set(key, { until: now() + FLOOR_BACKOFF_MS, detail: window.detail });
      return { kind: 'probe' };
    },
    isOpen,
    open(key, detail, retryAfterMs) {
      const forMs = Math.max(RETRY_BACKOFF_MS, retryAfterMs ?? FLOOR_BACKOFF_MS);
      windows.set(key, { until: now() + Math.min(FLOOR_BACKOFF_MS, forMs), detail });
    },
    close(key) {
      windows.delete(key);
    },
    release(key) {
      const window = windows.get(key);
      if (window !== undefined) windows.set(key, { until: now(), detail: window.detail });
    },
  };
}
