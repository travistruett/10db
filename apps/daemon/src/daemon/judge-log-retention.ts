import {
  clearJudgeCallInputsBefore,
  deleteJudgeCallsBefore,
  enableIncrementalVacuum,
  freePageCount,
  reclaimFreePages,
  type TendbDatabase,
  type WriteContext,
} from '@10db/db';
import { JUDGE_INPUT_RETENTION_MS, JUDGE_LOG_RETENTION_MS } from '../judge';
import type { Logger } from '../log';

/** Calls cleared or deleted in one write: the daemon's thread is held for a few milliseconds, not a prune. */
export const JUDGE_PRUNE_BATCH = 25;
/** Free pages handed back to the file in one step. */
export const JUDGE_RECLAIM_PAGES = 256;
/** How often the log is pruned after the start-up run. */
export const JUDGE_PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;

export interface JudgeLogRetentionDeps {
  readonly db: TendbDatabase;
  readonly write: <T>(fn: (ctx: WriteContext) => T) => T;
  readonly now: () => Date;
  readonly logger: Logger;
}

export interface JudgeLogRetention {
  /** Prunes once and answers when it is done; a run asked for while one is going joins it. Never rejects. */
  run(): Promise<void>;
  /** Prunes every `JUDGE_PRUNE_EVERY_MS`; the first run is the caller's. */
  start(): void;
  /** Ends the timer and the run going: no batch starts after it. */
  stop(): void;
}

/**
 * Keeps the judge's call log small. A call's stored input (`state`, task text and a diff, most of the table)
 * is cleared after `JUDGE_INPUT_RETENTION_MS` and the rest of the row is deleted after
 * `JUDGE_LOG_RETENTION_MS`. Each step is its own short write with a turn of the event loop between, and the
 * pages they free are handed back to the file in short steps too, so the database file shrinks.
 *
 * The first run also puts the file in incremental-vacuum mode, which rewrites it once; it runs before the
 * daemon listens, after the inputs are cleared so the rewrite copies less. A rewrite that failed is not
 * retried by a later run, which only hands back free pages in short steps.
 */
export function createJudgeLogRetention(deps: JudgeLogRetentionDeps): JudgeLogRetention {
  const abort = new AbortController();
  let running: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;
  // Only the first run may rewrite the file: a later one would hold the live daemon for the whole rewrite.
  let mayRewrite = true;
  const yieldThread = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  /** Repeats `step` until a batch comes back short, so each write stays small. */
  const inBatches = async (step: () => number): Promise<number> => {
    let total = 0;
    while (!abort.signal.aborted) {
      const done = step();
      total += done;
      if (done < JUDGE_PRUNE_BATCH) break;
      await yieldThread();
    }
    return total;
  };

  const prune = async (): Promise<void> => {
    const startedAt = performance.now();
    const now = deps.now().getTime();
    const clearBefore = new Date(now - JUDGE_INPUT_RETENTION_MS).toISOString();
    const deleteBefore = new Date(now - JUDGE_LOG_RETENTION_MS).toISOString();
    let after: string | null = null;
    const cleared = await inBatches(() => {
      const progress = deps.write((ctx) =>
        clearJudgeCallInputsBefore(ctx, clearBefore, JUDGE_PRUNE_BATCH, after),
      );
      after = progress.after;
      return progress.cleared;
    });
    const deleted = await inBatches(() =>
      deps.write((ctx) => deleteJudgeCallsBefore(ctx, deleteBefore, JUDGE_PRUNE_BATCH)),
    );
    let rewrote = false;
    if (mayRewrite && !abort.signal.aborted) rewrote = enableIncrementalVacuum(deps.db);
    mayRewrite = false;
    const freeBefore = freePageCount(deps.db);
    while (!abort.signal.aborted && reclaimFreePages(deps.db, JUDGE_RECLAIM_PAGES) > 0)
      await yieldThread();
    deps.logger.info(
      {
        cleared,
        deleted,
        rewrote,
        pagesFreed: freeBefore - freePageCount(deps.db),
        elapsedMs: Math.round(performance.now() - startedAt),
        stopped: abort.signal.aborted,
      },
      'pruned the judge call log',
    );
  };

  const run = (): Promise<void> => {
    running ??= prune()
      .catch((error: unknown) => {
        deps.logger.warn({ err: error }, 'could not prune the judge call log');
      })
      .finally(() => {
        running = null;
      });
    return running;
  };

  return {
    run,
    start() {
      if (timer !== null) return;
      timer = setInterval(() => {
        void run();
      }, JUDGE_PRUNE_EVERY_MS);
      timer.unref();
    },
    stop() {
      abort.abort();
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}
