import { copyFileSync, rmSync } from 'node:fs';
import { isNotNull, sql } from 'drizzle-orm';
import { openDatabase } from '../database';
import * as schema from '../schema';
import { KnowledgeIndex, rebuildKnowledgeIndex } from './knowledge-search';

const leftovers = (path: string): string[] => [
  path,
  `${path}-wal`,
  `${path}-shm`,
  `${path}-journal`,
];

/**
 * Writes a copy of the database file `source` to `dest` with the secrets the database holds removed: every
 * review link's address (it carries the link's secret), every review build's sign-in cookies and every Web Push
 * subscription, and the env block of every project's and session's harness settings. Everything else 10db keeps secret is in the Keychain or stored as a hash.
 *
 * The scrub runs on a scratch copy beside `dest`, never on `source`, and `VACUUM INTO` then writes `dest` fresh, so
 * no scrubbed value survives in a free page. `dest` is replaced if it exists; the scratch copy is always removed.
 */
export function copyWithoutSecrets(
  source: string,
  dest: string,
  opts: { readonly nativeBinding?: string } = {},
): void {
  const scratch = `${dest}.scrub`;
  for (const path of [...leftovers(scratch), ...leftovers(dest)]) rmSync(path, { force: true });
  try {
    copyFileSync(source, scratch);
    const db = openDatabase(scratch, opts);
    try {
      db.transaction((tx) => {
        tx.update(schema.reviewLinks).set({ url: null }).run();
        tx.update(schema.reviewGenerations).set({ cookies: [] }).run();
        tx.delete(schema.pushSubscriptions).run();
        // A builder may put a token in their harness settings' env, though the editor warns against it.
        tx.update(schema.projects)
          .set({
            claudeHarnessSettings: sql`json_remove(${schema.projects.claudeHarnessSettings}, '$.env')`,
          })
          .where(isNotNull(schema.projects.claudeHarnessSettings))
          .run();
        tx.update(schema.sessions)
          .set({ harnessSettings: sql`json_remove(${schema.sessions.harnessSettings}, '$.env')` })
          .where(isNotNull(schema.sessions.harnessSettings))
          .run();
      });
      db.$client.prepare('VACUUM INTO ?').run(dest);
    } finally {
      db.$client.close();
    }
    // VACUUM may renumber the implicit rowids the knowledge search indexes are keyed on.
    const copy = openDatabase(dest, opts);
    try {
      for (const index of Object.values(KnowledgeIndex)) rebuildKnowledgeIndex(copy, index);
      copy.$client.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      copy.$client.close();
    }
  } finally {
    for (const path of leftovers(scratch)) rmSync(path, { force: true });
  }
}
