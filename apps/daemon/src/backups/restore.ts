import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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
import Database from 'better-sqlite3';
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
const PROGRESS_FILE = 'restore.progress.json';

const SIDE_FILES = ['', '-wal', '-shm', '-journal'] as const;
const MOVE_SUFFIXES = ['-journal', '-shm', '-wal', ''] as const;
const SideSuffix = z.enum(SIDE_FILES);
const RestoreProgress = z
  .object({
    kept: z.string().nullable(),
    suffixes: z.array(SideSuffix),
  })
  .refine((value) => new Set(value.suffixes).size === value.suffixes.length, {
    message: 'duplicate database suffix',
  });
type RestoreProgress = z.infer<typeof RestoreProgress>;

const CheckpointResult = z.array(
  z.object({ busy: z.number(), log: z.number(), checkpointed: z.number() }),
);

class RestoreBusyError extends Error {
  override readonly name = 'RestoreBusyError';
}

function isSqliteBusy(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const { code } = error;
  return (
    typeof code === 'string' && (code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED'))
  );
}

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

/** `path`, or the first numbered name beside it whose complete SQLite file set is unused. */
function unused(path: string): string {
  const stem = path.slice(0, -'.sqlite'.length);
  let candidate = path;
  for (let n = 2; SIDE_FILES.some((suffix) => existsSync(`${candidate}${suffix}`)); n += 1) {
    candidate = `${stem}-${String(n)}.sqlite`;
  }
  return candidate;
}

function syncDirectory(path: string): void {
  const fd = openSync(path, constants.O_RDONLY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeProgress(dataDir: string, progress: RestoreProgress): void {
  const path = join(dataDir, PROGRESS_FILE);
  const temporary = `${path}.tmp`;
  rmSync(temporary, { force: true });
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, `${JSON.stringify(progress)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
  syncDirectory(dataDir);
}

function readProgress(dataDir: string): RestoreProgress {
  const path = join(dataDir, PROGRESS_FILE);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new InvalidError(
      `10db cannot resume the pending restore: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = RestoreProgress.safeParse(json);
  if (!parsed.success) {
    throw new InvalidError(`10db cannot resume the pending restore: ${parsed.error.message}`);
  }
  return parsed.data;
}

function keptPath(backupsDir: string, name: string): string {
  if (!/^10db-pre-restore-\d{8}T\d{6}(?:-\d+)?\.sqlite$/.test(name) || basename(name) !== name) {
    throw new InvalidError('10db cannot resume the pending restore: invalid backup name');
  }
  return join(backupsDir, name);
}

function prepareProgress(
  opts: SqliteOptions & {
    readonly dataDir: string;
    readonly backupsDir: string;
    readonly now: Date;
  },
): RestoreProgress {
  const current = join(opts.dataDir, DATABASE_FILE);
  if (existsSync(current)) {
    const sideCopies = new Map<string, string>();
    const checkpointCopy = (suffix: string): string => `${current}.restore-checkpoint${suffix}`;
    for (const suffix of SIDE_FILES.slice(1)) rmSync(checkpointCopy(suffix), { force: true });
    try {
      for (const suffix of SIDE_FILES.slice(1)) {
        const source = `${current}${suffix}`;
        if (!existsSync(source)) continue;
        const copy = checkpointCopy(suffix);
        copyFileSync(source, copy);
        sideCopies.set(suffix, copy);
      }
    } catch (error) {
      for (const suffix of SIDE_FILES.slice(1)) rmSync(checkpointCopy(suffix), { force: true });
      throw error;
    }
    let db: Database.Database | null = null;
    let checkpointError: unknown = null;
    try {
      db = new Database(
        current,
        opts.nativeBinding === undefined ? {} : { nativeBinding: opts.nativeBinding },
      );
      db.pragma('busy_timeout = 5000');
      const [checkpoint] = CheckpointResult.parse(db.pragma('wal_checkpoint(TRUNCATE)'));
      if (checkpoint === undefined || checkpoint.busy !== 0) throw new RestoreBusyError();
    } catch (error) {
      checkpointError = error;
    } finally {
      try {
        db?.close();
      } catch (error) {
        checkpointError ??= error;
      }
    }
    if (checkpointError !== null) {
      for (const suffix of SIDE_FILES.slice(1)) {
        const copy = sideCopies.get(suffix);
        if (copy === undefined) rmSync(`${current}${suffix}`, { force: true });
        else copyFileSync(copy, `${current}${suffix}`);
      }
    }
    for (const copy of sideCopies.values()) rmSync(copy, { force: true });
    if (checkpointError instanceof RestoreBusyError || isSqliteBusy(checkpointError)) {
      throw new InvalidError('10db cannot restore while the current database is busy');
    }
    // A damaged original is still the rollback copy. Keep its complete file set unchanged.
  }
  const suffixes = MOVE_SUFFIXES.filter((suffix) => existsSync(`${current}${suffix}`));
  mkdirSync(opts.backupsDir, { recursive: true });
  const kept = suffixes.includes('')
    ? basename(unused(join(opts.backupsDir, backupFileName('pre-restore', opts.now))))
    : null;
  const progress = { kept, suffixes } satisfies RestoreProgress;
  writeProgress(opts.dataDir, progress);
  return progress;
}

function resumeMoves(
  dataDir: string,
  backupsDir: string,
  progress: RestoreProgress,
): string | null {
  const current = join(dataDir, DATABASE_FILE);
  if (progress.kept === null) {
    if (progress.suffixes.includes('')) {
      throw new InvalidError('10db cannot resume the pending restore: missing backup name');
    }
    for (const suffix of MOVE_SUFFIXES) {
      if (!progress.suffixes.includes(suffix) && existsSync(`${current}${suffix}`)) {
        throw new InvalidError('10db cannot resume the pending restore: database files changed');
      }
    }
    for (const suffix of progress.suffixes) rmSync(`${current}${suffix}`, { force: true });
    syncDirectory(dataDir);
    syncDirectory(backupsDir);
    return null;
  }

  const kept = keptPath(backupsDir, progress.kept);
  for (const suffix of MOVE_SUFFIXES) {
    const source = `${current}${suffix}`;
    const destination = `${kept}${suffix}`;
    if (!progress.suffixes.includes(suffix)) {
      if (existsSync(source) || existsSync(destination)) {
        throw new InvalidError('10db cannot resume the pending restore: database files changed');
      }
      continue;
    }
    const hasSource = existsSync(source);
    const hasDestination = existsSync(destination);
    if (hasSource === hasDestination) {
      throw new InvalidError('10db cannot resume the pending restore: rollback copy is ambiguous');
    }
    if (hasSource) renameSync(source, destination);
    syncDirectory(dataDir);
    syncDirectory(backupsDir);
  }
  return kept;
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
  const progressPath = join(opts.dataDir, PROGRESS_FILE);
  if (!existsSync(pending)) {
    if (existsSync(progressPath)) {
      rmSync(progressPath);
      syncDirectory(opts.dataDir);
    }
    return null;
  }
  const current = join(opts.dataDir, DATABASE_FILE);
  const progress = existsSync(progressPath) ? readProgress(opts.dataDir) : prepareProgress(opts);
  const kept = resumeMoves(opts.dataDir, opts.backupsDir, progress);
  syncDirectory(opts.dataDir);
  syncDirectory(opts.backupsDir);
  renameSync(pending, current);
  syncDirectory(opts.dataDir);
  rmSync(progressPath);
  syncDirectory(opts.dataDir);
  return { kept };
}
