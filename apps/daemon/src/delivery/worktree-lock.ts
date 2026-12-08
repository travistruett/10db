import type { BatchId } from '@10db/contracts';

type BatchLock<K extends string = BatchId> = <T>(key: K, fn: () => Promise<T>) => Promise<T>;

/** A lock per batch: each call runs once every earlier one for the same batch has settled. */
function batchLock<K extends string = BatchId>(): BatchLock<K> {
  /** The tail of each batch's work: what the next caller waits for. */
  const tails = new Map<K, Promise<unknown>>();
  return async <T>(batchId: K, fn: () => Promise<T>): Promise<T> => {
    const previous = tails.get(batchId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    tails.set(batchId, tail);
    try {
      return await run;
    } finally {
      if (tails.get(batchId) === tail) tails.delete(batchId);
    }
  };
}

/**
 * Runs `fn` once every earlier call for the same batch has settled, so a ship's repair, a queued
 * reopen, an abandon and a removal never act on one worktree at once, whichever queue they run in.
 * Not reentrant: `fn` must not take the lock for the same batch.
 */
export const withWorktreeLock = batchLock();

/**
 * The same for a batch's copy teardown, whose scratch branch and path are one per batch. Apart from
 * the worktree lock, which retiring a worktree takes. Not reentrant.
 */
export const withTeardownLock = batchLock();

/**
 * The same for stopping and starting a batch's containers, so a Retry never starts them while a stop
 * is still going. Keyed by the park owner's key: a batch's id, or a copy's. Not reentrant.
 */
export const withContainerLock = batchLock<string>();
