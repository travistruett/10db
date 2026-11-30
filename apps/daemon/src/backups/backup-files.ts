import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** The time part of a backup's name, `20261129T030000`, which sorts in time order. */
export const backupStamp = (d: Date): string => d.toISOString().replace(/[-:]/g, '').slice(0, 15);

/** A backup's file name: `10db-<label>-<stamp>.sqlite`. */
export const backupFileName = (label: string, now: Date): string =>
  `10db-${label}-${backupStamp(now)}.sqlite`;

/** The one fixed name a copy of a label is written to before it is renamed. */
export const partialFileName = (label: string): string => `10db-${label}.partial`;

/**
 * Deletes all but the newest `keep` backups of a label, never `spare`. A file that can't be deleted is skipped, so
 * the rest still go. Returns the deleted paths and the ones that couldn't be, oldest first.
 */
export function pruneBackups(
  dir: string,
  label: string,
  keep: number,
  spare?: string,
): { readonly removed: string[]; readonly failed: string[] } {
  const files = readdirSync(dir)
    .filter((f) => f.startsWith(`10db-${label}-`) && f.endsWith('.sqlite'))
    .sort()
    .reverse();
  const doomed = files
    .slice(keep)
    .map((f) => join(dir, f))
    .filter((path) => path !== spare);
  const removed: string[] = [];
  const failed: string[] = [];
  for (const file of doomed.reverse()) {
    try {
      rmSync(file, { force: true });
      removed.push(file);
    } catch {
      failed.push(file);
    }
  }
  return { removed, failed };
}

/** The newest backup of a label in `dir`, or null when there is none or the folder can't be read. */
export function newestBackup(dir: string, label: string): string | null {
  try {
    const newest = readdirSync(dir)
      .filter((f) => f.startsWith(`10db-${label}-`) && f.endsWith('.sqlite'))
      .sort()
      .at(-1);
    return newest === undefined ? null : join(dir, newest);
  } catch {
    return null;
  }
}
