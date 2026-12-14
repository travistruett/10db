import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { BatchState, InvalidError } from '@10db/contracts';
import {
  createStore,
  listProjects,
  migrateDatabase,
  NewerSchemaError,
  openDatabase,
  schema,
  type TendbDatabase,
} from '@10db/db';
import { eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { makePrivate } from '../accounts';
import { noteCopiesToRemake } from '../delivery';
import { resolveMovedOffsiteBackupCard } from '../inbox';
import { backupFileName } from './backup-files';
import { forgetOffsiteCopy } from './offsite';

/** A checked and rewritten export, waiting for the next start to swap it in. */
const PENDING_FILE = 'restore.pending.sqlite';
/** Where an export is checked and rewritten; never read by a start. */
const STAGING_FILE = 'restore.staging.sqlite';
const DATABASE_FILE = '10db.sqlite';

const SIDE_FILES = ['', '-wal', '-shm', '-journal'] as const;

/** The batch states that still need their worktree. */
const LIVE_COPIES: readonly BatchState[] = [
  BatchState.Cutting,
  BatchState.Open,
  BatchState.Shipping,
  BatchState.Failed,
];

const TableCount = z.object({ n: z.number() });

interface SqliteOptions {
  readonly nativeBinding?: string;
}

interface StageDeps extends SqliteOptions {
  /** The database in use, which a confirmed restore replaces. */
  readonly db: TendbDatabase;
  readonly dataDir: string;
  /** This daemon's worktree folder; restored copies are placed under it. */
  readonly worktreeRoot: string;
  readonly migrationsDir: string;
  readonly now: Date;
}

const removeDatabaseFile = (path: string): void => {
  for (const suffix of SIDE_FILES) rmSync(`${path}${suffix}`, { force: true });
};

const sqliteOptions = ({ nativeBinding }: SqliteOptions): SqliteOptions =>
  nativeBinding === undefined ? {} : { nativeBinding };

/** Opens the staged copy and brings it to this build's schema, or says in a sentence why it can't. */
function openExport(staging: string, file: string, deps: StageDeps): TendbDatabase {
  const notAnExport = () => new InvalidError(`${file} is not a 10db export.`);
  let db: TendbDatabase;
  try {
    db = openDatabase(staging, sqliteOptions(deps));
  } catch {
    throw notAnExport();
  }
  try {
    const tables = TableCount.parse(
      db.$client
        .prepare(
          "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('projects', '__drizzle_migrations')",
        )
        .get(),
    ).n;
    if (tables !== 2) throw notAnExport();
    migrateDatabase(db, deps.migrationsDir);
    return db;
  } catch (error) {
    db.$client.close();
    if (error instanceof InvalidError) throw error;
    if (error instanceof NewerSchemaError) {
      throw new InvalidError(
        'This export was made by a newer version of 10db. Update 10db on this Mac, then restore it.',
      );
    }
    const why = error instanceof Error ? error.message : String(error);
    throw new InvalidError(`10db can't read this export: ${why}`);
  }
}

/** Points what the export records as folders of the old Mac at this one's. */
function moveToThisMac(db: TendbDatabase, deps: StageDeps): void {
  const accountsRoot = join(deps.dataDir, 'accounts');
  createStore(db, () => deps.now).write((ctx) => {
    const accounts = ctx.tx
      .select({ id: schema.accounts.id, configDir: schema.accounts.configDir })
      .from(schema.accounts)
      .all();
    for (const { id, configDir } of accounts) {
      const [parent, owner, folder] = configDir?.split(sep).slice(-3) ?? [];
      if (parent !== 'accounts' || owner !== id || folder === undefined) continue;
      const here = join(accountsRoot, id, folder);
      makePrivate(accountsRoot, here);
      ctx.tx
        .update(schema.accounts)
        .set({ configDir: here })
        .where(eq(schema.accounts.id, id))
        .run();
    }
    const copies = ctx.tx
      .select({
        id: schema.batches.id,
        state: schema.batches.state,
        path: schema.batches.worktreePath,
      })
      .from(schema.batches)
      .where(isNotNull(schema.batches.worktreePath))
      .all();
    const toRemake: string[] = [];
    for (const { id, state, path } of copies) {
      if (path === null) continue;
      const live = LIVE_COPIES.includes(state);
      if (live) toRemake.push(id);
      // The same project folder and copy name, under this Mac's worktree folder.
      const here = join(deps.worktreeRoot, basename(dirname(path)), basename(path));
      ctx.tx
        .update(schema.batches)
        .set({ worktreePath: live ? here : null })
        .where(eq(schema.batches.id, id))
        .run();
    }
    noteCopiesToRemake(ctx, toRemake);
    // A session's own copy stays behind; it asks where to work again at its next change.
    ctx.tx
      .update(schema.chats)
      .set({ workPlace: null, worktreePath: null, branch: null, baseHead: null })
      .where(isNotNull(schema.chats.worktreePath))
      .run();
    // An export made before the export left these out still names a folder.
    forgetOffsiteCopy(ctx);
    resolveMovedOffsiteBackupCard(ctx);
  });
}

/**
 * Checks `file`, rewrites a copy of it for this Mac and leaves it where the next start swaps it in.
 * Answers `needs_confirmation`, changing nothing, when there are projects here and `replace` is not set.
 */
export function stageRestore(
  deps: StageDeps,
  input: { readonly file: string; readonly replace?: boolean | undefined },
): 'staged' | 'needs_confirmation' {
  const { file } = input;
  if (!isAbsolute(file) || !existsSync(file) || !statSync(file).isFile()) {
    throw new InvalidError(`${file} is not a 10db export.`);
  }
  const staging = join(deps.dataDir, STAGING_FILE);
  removeDatabaseFile(staging);
  try {
    copyFileSync(file, staging);
    const db = openExport(staging, file, deps);
    try {
      if (input.replace !== true && listProjects(deps.db).length > 0) return 'needs_confirmation';
      moveToThisMac(db, deps);
      // One file, so the rename below carries everything.
      db.$client.pragma('journal_mode = DELETE');
    } finally {
      db.$client.close();
    }
    const pending = join(deps.dataDir, PENDING_FILE);
    removeDatabaseFile(pending);
    renameSync(staging, pending);
    return 'staged';
  } finally {
    removeDatabaseFile(staging);
  }
}

/** `path`, or the first numbered name beside it that nothing holds. */
function unused(path: string): string {
  const stem = path.slice(0, -'.sqlite'.length);
  let candidate = path;
  for (let n = 2; existsSync(candidate); n += 1) candidate = `${stem}-${String(n)}.sqlite`;
  return candidate;
}

/**
 * Swaps a staged restore in, keeping the database it replaces in `backupsDir`. Runs before the database
 * is opened, with the instance lock held. Returns the kept copy, or null when there was nothing to keep.
 * A start that stopped part-way through finishes here the next time.
 */
export function applyPendingRestore(
  opts: SqliteOptions & {
    readonly dataDir: string;
    readonly backupsDir: string;
    readonly now: Date;
  },
): { readonly kept: string | null } | null {
  const pending = join(opts.dataDir, PENDING_FILE);
  if (!existsSync(pending)) return null;
  const current = join(opts.dataDir, DATABASE_FILE);
  let kept: string | null = null;
  if (existsSync(current)) {
    // Folds the write-ahead log in, so the kept copy is one file. A database that won't open is kept
    // as it is, with its side files.
    try {
      const db = openDatabase(current, sqliteOptions(opts));
      try {
        db.$client.pragma('wal_checkpoint(TRUNCATE)');
      } finally {
        db.$client.close();
      }
    } catch {
      // Kept below, unchanged.
    }
    mkdirSync(opts.backupsDir, { recursive: true });
    kept = unused(join(opts.backupsDir, backupFileName('pre-restore', opts.now)));
  }
  // A side file left beside the restored database would be read as part of it. The database itself
  // moves last, so a swap cut short still finds it here and never a side file without it.
  for (const suffix of [...SIDE_FILES].reverse()) {
    const from = `${current}${suffix}`;
    if (!existsSync(from)) continue;
    if (kept === null) rmSync(from, { force: true });
    else renameSync(from, `${kept}${suffix}`);
  }
  renameSync(pending, current);
  return { kept };
}
