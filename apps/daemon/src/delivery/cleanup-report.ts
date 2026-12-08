import { execFile } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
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

/** What counting a removal needs of the delivery context. */
type CleanupContext = Pick<DeliveryContext, 'state' | 'clock'>;

/** What cleanup has removed so far; an unreadable or missing report reads as an empty one. */
export function readCleanupReport(db: DbReader): CleanupReport {
  const parsed = CleanupReport.safeParse(getAppSetting(db, REPORT_KEY));
  return parsed.success ? parsed.data : EMPTY_CLEANUP_REPORT;
}

/**
 * Whether what is removed now belongs to the first cleanup: no sweep has finished looking yet. A
 * sweep asks once, before it queues its removals, and says so for each as it is counted.
 */
export function inFirstSweep(db: DbReader): boolean {
  return readCleanupReport(db).firstSweep.finishedAt === null;
}

/** How a count belongs to a sweep. */
interface SweepShare {
  /** The folders the sweep left held, when it has just looked. */
  readonly held?: number;
  /** Whether the removals are the first cleanup's; left out, they are until a sweep has looked. */
  readonly first?: boolean;
}

/**
 * Adds `items` to the report and, when the sweep has just looked, when it did and how many folders
 * it left held. The first look ends the first cleanup.
 */
export function recordCleanup(
  ctx: CleanupContext,
  items: readonly Omit<CleanupItem, 'at'>[],
  sweep: SweepShare = {},
): void {
  const { held } = sweep;
  if (items.length === 0 && held === undefined) return;
  const at = ctx.clock.now().toISOString();
  ctx.state.write((w) => {
    const report = readCleanupReport(w.tx);
    const bytes = items.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
    const before = report.firstSweep;
    const first = sweep.first ?? before.finishedAt === null;
    const next: CleanupReport = {
      firstSweep: first
        ? {
            finishedAt: before.finishedAt ?? (held === undefined ? null : at),
            bytesFreed: before.bytesFreed + bytes,
            removedCount: before.removedCount + items.length,
          }
        : before,
      bytesFreed: report.bytesFreed + bytes,
      removedCount: report.removedCount + items.length,
      lastSweptAt: held === undefined ? report.lastSweptAt : at,
      held: held ?? report.held,
      recent: [...items.map((item) => ({ ...item, at })).reverse(), ...report.recent].slice(
        0,
        CLEANUP_RECENT_LIMIT,
      ),
    };
    setAppSetting(w, REPORT_KEY, next);
  });
}

/**
 * Written by scripts/release/install-app.sh into the self-update folder, `<data dir>/self-update`:
 * one line for each database backup it pruned.
 */
export const PRUNED_BACKUPS_FILE = 'pruned-backups';

/** One line of that file: the backup's size in KiB, empty when `du` could not say, a tab, its path. */
const PrunedBackupLine = z
  .string()
  .regex(/^\d*\t\/[^\t]+$/)
  .transform((line) => {
    const [kib = '', name = ''] = line.split('\t');
    return { name, bytes: kib === '' ? null : Number.parseInt(kib, 10) * 1024 };
  });

/**
 * Counts the database backups the last install pruned, from the list it left in `dir`, and removes
 * the list. A line that can't be read is passed over; no list means no install pruned anything.
 */
export function countPrunedBackups(ctx: CleanupContext, dir: string): void {
  const file = join(dir, PRUNED_BACKUPS_FILE);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return;
  }
  const items = text.split('\n').flatMap((line) => {
    const parsed = PrunedBackupLine.safeParse(line);
    return parsed.success ? [{ kind: CleanupKind.Backup, ...parsed.data }] : [];
  });
  recordCleanup(ctx, items);
  rmSync(file, { force: true });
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
 * longer names it. A removal that leaves the folder records nothing. `first` is whether the sweep
 * that asks is the first cleanup's (`inFirstSweep`), read before the removal is queued.
 */
export function countWorktreeRemoval(
  ctx: DeliveryContext,
  batch: BatchDto,
  first: boolean,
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
      recordCleanup(ctx, [{ kind: CleanupKind.Worktree, name: path, bytes }], { first });
    return Promise.resolve();
  });
}
