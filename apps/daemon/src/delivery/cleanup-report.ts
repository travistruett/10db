import { execFile } from 'node:child_process';
import {
  CLEANUP_RECENT_LIMIT,
  CleanupKind,
  CleanupReport,
  EMPTY_CLEANUP_REPORT,
  type BatchDto,
  type CleanupItem,
} from '@10db/contracts';
import { getAppSetting, getBatch, setAppSetting, type DbReader } from '@10db/db';
import { z } from 'zod';
import type { DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';

/** The app setting that holds what cleanup removed. */
const REPORT_KEY = 'cleanup.report';

/** A folder that takes longer than this to measure is counted without its size. */
const MEASURE_TIMEOUT_MS = 60_000;

/** `du -sk`'s answer: the size in KiB, a tab, then the path. */
const DuOutput = z.string().regex(/^\d+\t/);

/** What cleanup has removed so far; an unreadable or missing report reads as an empty one. */
export function readCleanupReport(db: DbReader): CleanupReport {
  const parsed = CleanupReport.safeParse(getAppSetting(db, REPORT_KEY));
  return parsed.success ? parsed.data : EMPTY_CLEANUP_REPORT;
}

/**
 * Adds `items` to the report and, when the sweep has just looked, when it did and how many folders
 * it left held.
 */
export function recordCleanup(
  ctx: DeliveryContext,
  items: readonly Omit<CleanupItem, 'at'>[],
  look?: { readonly held: number },
): void {
  if (items.length === 0 && look === undefined) return;
  const at = ctx.clock.now().toISOString();
  ctx.state.write((w) => {
    const report = readCleanupReport(w.tx);
    const next: CleanupReport = {
      bytesFreed: report.bytesFreed + items.reduce((sum, item) => sum + (item.bytes ?? 0), 0),
      removedCount: report.removedCount + items.length,
      lastSweptAt: look === undefined ? report.lastSweptAt : at,
      held: look === undefined ? report.held : look.held,
      recent: [...items.map((item) => ({ ...item, at })).reverse(), ...report.recent].slice(
        0,
        CLEANUP_RECENT_LIMIT,
      ),
    };
    setAppSetting(w, REPORT_KEY, next);
  });
}

/** The space `path` takes, in bytes, by `du`; null when it can't be measured. */
function measure(path: string): Promise<number | null> {
  return new Promise((resolve) => {
    execFile(
      'du',
      ['-sk', '--', path],
      { timeout: MEASURE_TIMEOUT_MS, env: { PATH: '/usr/bin:/bin' } },
      // An error is not read: du still prints a total when a few files can't be read, and exits 1.
      (_error, stdout) => {
        const parsed = DuOutput.safeParse(stdout);
        resolve(parsed.success ? Number.parseInt(parsed.data, 10) * 1024 : null);
      },
    );
  });
}

/**
 * Counts the removal of `batch`'s worktree that `remove` queues: its size is measured in a job on the
 * batch's ship queue before the removal, and a job after it records the folder once the batch no
 * longer names it. A removal that leaves the folder records nothing.
 */
export function countWorktreeRemoval(
  ctx: DeliveryContext,
  batch: BatchDto,
  remove: () => void,
): void {
  const path = batch.worktreePath;
  if (path === null) {
    remove();
    return;
  }
  const key = jobKey(batch, JobQueue.Ship);
  let bytes: number | null = null;
  ctx.jobs.run(key, async () => {
    bytes = await measure(path);
  });
  remove();
  ctx.jobs.run(key, () => {
    if (getBatch(ctx.state.db, batch.id).worktreePath === null)
      recordCleanup(ctx, [{ kind: CleanupKind.Worktree, name: path, bytes }]);
    return Promise.resolve();
  });
}
