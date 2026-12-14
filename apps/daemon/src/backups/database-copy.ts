import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { TendbDatabase } from '@10db/db';
import { backupFileName, partialFileName } from './backup-files';

/** A consistent online copy via SQLite's backup API (safe while the daemon writes). */
export async function backupDatabase(
  db: TendbDatabase,
  dir: string,
  label: string,
  now: Date,
): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, backupFileName(label, now));
  // One fixed name per label: the instance lock makes the daemon its only writer. SQLite's backup opens an
  // existing destination as a database, so a half-written leftover from a killed copy is removed first.
  const partial = join(dir, partialFileName(label));
  for (const leftover of [partial, `${partial}-journal`, `${partial}-wal`]) {
    rmSync(leftover, { force: true });
  }
  await db.$client.backup(partial);
  renameSync(partial, file);
  return file;
}
