import { copyFileSync, rmSync } from 'node:fs';
import {
  HOOK_APPROVAL_DETAIL,
  hookWithoutKeys,
  InboxState,
  MCP_APPROVAL_DETAIL,
} from '@10db/contracts';
import { and, eq, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { openDatabase } from '../database';
import * as schema from '../schema';
import { KnowledgeIndex, rebuildKnowledgeIndex } from './knowledge-search';
import { SettingPrefix } from './setting-prefixes';
import type { DbTx } from './store';

const leftovers = (path: string): string[] => [
  path,
  `${path}-wal`,
  `${path}-shm`,
  `${path}-journal`,
];

const startsWith = (prefix: string): SQL =>
  sql`substr(${schema.appSettings.key}, 1, ${prefix.length}) = ${prefix}`;

/** A SHA-256 no one holds the secret of, a different one on each row. */
const UNUSABLE_HASH = sql`lower(hex(randomblob(32)))`;

const StoredHooks = z.record(z.string(), z.looseObject({ summary: z.string() }));

/** Keeps each approved or kept-off hook by its hash, shown without its keys. */
function clearHookKeys(tx: DbTx): void {
  const stored = tx
    .select()
    .from(schema.appSettings)
    .where(or(startsWith(SettingPrefix.HookApprovals), startsWith(SettingPrefix.HookRefusals)))
    .all();
  for (const { key, value } of stored) {
    const hooks = StoredHooks.safeParse(value);
    // A value of another shape is read as no hooks at all, so nothing is lost with it.
    const kept = Object.entries(hooks.data ?? {}).map(([hash, hook]) => [
      hash,
      { ...hook, summary: hookWithoutKeys(hook.summary) },
    ]);
    tx.update(schema.appSettings)
      .set({ value: Object.fromEntries(kept) })
      .where(eq(schema.appSettings.key, key))
      .run();
  }
}

/** Clears what a project's app commands and its picture sign-in printed; how each went stays. */
function clearCommandOutput(tx: DbTx): void {
  for (const [prefix, field] of [
    [SettingPrefix.CommandRun, '$.output'],
    [SettingPrefix.FailedSignIn, '$.tail'],
  ] as const)
    tx.update(schema.appSettings)
      .set({ value: sql`json_replace(${schema.appSettings.value}, ${field}, '')` })
      .where(startsWith(prefix))
      .run();
}

/**
 * Clears the config that a card about a repo's MCP server or hooks spells out. An open one can't be answered
 * without it, so it is closed: the next session that meets the config asks again.
 */
function clearCardConfigs(tx: DbTx): void {
  const holds = (key: string): SQL =>
    sql`json_extract(${schema.inboxItems.detail}, ${`$.${key}`}) IS NOT NULL`;
  const asksAboutConfig = or(holds(MCP_APPROVAL_DETAIL), holds(HOOK_APPROVAL_DETAIL));
  tx.update(schema.inboxItems)
    .set({ state: InboxState.Cancelled })
    .where(and(eq(schema.inboxItems.state, InboxState.Open), asksAboutConfig))
    .run();
  tx.update(schema.inboxItems)
    .set({
      body: 'What this card asked about is not kept in a copy.',
      detail: sql`json_remove(${schema.inboxItems.detail}, ${`$.${MCP_APPROVAL_DETAIL}`}, ${`$.${HOOK_APPROVAL_DETAIL}`})`,
    })
    .where(asksAboutConfig)
    .run();
}

/**
 * Writes a copy of the database file `source` to `dest` without what the database keeps from an agent: every review
 * link's address and secret's hash, every paired device's, every Web Push subscription, the env block of every
 * project's and session's harness settings, what a sign-in or another app command printed, the keys in a project's
 * hooks, and the config a card spells out. Everything else 10db keeps secret is in the Keychain.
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
        tx.update(schema.reviewLinks).set({ url: null, secretHash: UNUSABLE_HASH }).run();
        tx.update(schema.devices).set({ tokenHash: UNUSABLE_HASH }).run();
        tx.delete(schema.pushSubscriptions).run();
        clearCommandOutput(tx);
        clearHookKeys(tx);
        clearCardConfigs(tx);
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
