import type { TendbDatabase } from '../database';
import { KnowledgeIndex, rebuildKnowledgeIndex } from './knowledge-search';

/** SQLite's `auto_vacuum` value for incremental mode. */
const AUTO_VACUUM_INCREMENTAL = 2;

/** The pages the file holds that no table or index uses. */
export function freePageCount(db: TendbDatabase): number {
  return Number(db.$client.pragma('freelist_count', { simple: true }));
}

/**
 * Puts the file in incremental-vacuum mode, which lets `reclaimFreePages` hand free pages back in small
 * steps. SQLite switches the mode only by rewriting the whole file (VACUUM), so this is done once, holds
 * the thread for the length of the rewrite and does nothing when the file is already in the mode.
 * Answers whether it rewrote the file.
 *
 * A VACUUM may renumber the implicit rowids the knowledge search indexes are keyed on, so both are rebuilt
 * from their tables straight after, before anything searches.
 */
export function enableIncrementalVacuum(db: TendbDatabase): boolean {
  const client = db.$client;
  if (Number(client.pragma('auto_vacuum', { simple: true })) === AUTO_VACUUM_INCREMENTAL)
    return false;
  client.pragma(`auto_vacuum = ${String(AUTO_VACUUM_INCREMENTAL)}`);
  client.exec('VACUUM');
  // The rewrite goes through the log; fold it back so the file's WAL does not stay as large as the database.
  client.pragma('wal_checkpoint(TRUNCATE)');
  for (const index of Object.values(KnowledgeIndex)) rebuildKnowledgeIndex(db, index);
  return true;
}

/**
 * Gives up to `pages` free pages back to the file and answers how many are still free. Each call is one short
 * write; a file that is not in incremental-vacuum mode frees nothing.
 */
export function reclaimFreePages(db: TendbDatabase, pages: number): number {
  db.$client.pragma(`incremental_vacuum(${String(pages)})`);
  return freePageCount(db);
}
