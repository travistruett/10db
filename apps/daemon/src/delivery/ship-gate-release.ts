import type { BatchId, ProjectId } from '@10db/contracts';

/** The ships whose gate waits (for others' files, a fix task or a crash's rerun) that a project's answer can end. */
export interface ShipGateReleases {
  /**
   * Runs `wait` for a ship's gate with a signal that its `signal` ends and `release` ends too. True means the
   * gate runs again: the wait ran out, or it was released while the ship was not stopped. False means the
   * ship was stopped or cancelled, or `wait` itself says so.
   */
  hold(
    batch: { readonly id: BatchId; readonly projectId: ProjectId },
    signal: AbortSignal,
    wait: (heldSignal: AbortSignal) => Promise<boolean>,
  ): Promise<boolean>;
  /** Ends the wait of each ship of the project that is held and not stopped; returns how many. */
  release(projectId: ProjectId): number;
}

interface Held {
  readonly projectId: ProjectId;
  readonly stopped: () => boolean;
  readonly release: () => void;
}

export function createShipGateReleases(): ShipGateReleases {
  const held = new Map<BatchId, Held>();
  return {
    async hold(batch, signal, wait) {
      const own = new AbortController();
      const state = { released: false };
      const stopped = (): boolean => signal.aborted;
      const stop = (): void => {
        own.abort();
      };
      if (stopped()) return false;
      signal.addEventListener('abort', stop, { once: true });
      held.set(batch.id, {
        projectId: batch.projectId,
        stopped,
        release: () => {
          state.released = true;
          own.abort();
        },
      });
      try {
        const completed = await wait(own.signal);
        if (stopped()) return false;
        return state.released || completed;
      } finally {
        signal.removeEventListener('abort', stop);
        held.delete(batch.id);
      }
    },
    release(projectId) {
      let count = 0;
      for (const entry of held.values()) {
        if (entry.projectId !== projectId || entry.stopped()) continue;
        entry.release();
        count += 1;
      }
      return count;
    },
  };
}
