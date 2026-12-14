import { mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, realpath, rename, stat } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';
import {
  EventType,
  DomainError,
  OffsiteCopyResult,
  type OffsiteBackupStatus,
} from '@10db/contracts';
import {
  copyWithoutSecrets,
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { backupFileName, newestBackup, partialFileName, pruneBackups } from './backup-files';
import { findGoogleDriveFolders } from './cloud-folders';

export const OffsiteSetting = {
  Folder: 'backups.offsite_folder',
  Last: 'backups.offsite_last',
  /** How many copies in a row have failed; absent once one succeeds. */
  Failures: 'backups.offsite_failures',
} as const;

/**
 * Drops the chosen folder and how the copies to it went, so nothing is copied off the Mac until a folder is
 * picked again. For a database on its way to being another Mac's, where the same path may exist.
 */
export function forgetOffsiteCopy(ctx: WriteContext): void {
  for (const key of Object.values(OffsiteSetting)) deleteAppSetting(ctx, key);
}

/** Failed copies in a row before the builder is told outside Settings. */
export const OFFSITE_FAILURES_BEFORE_ALERT = 2;

/** Where the builder is told the off-Mac copy keeps failing, and that it recovered. */
export interface OffsiteAlert {
  /** Called on each failed copy from the threshold on, with how many have failed in a row and the latest message. */
  raise(failures: number, message: string): void;
  /** Called when the copy works again or is turned off. */
  clear(): void;
}

const OFFSITE = 'offsite';
const NIGHTLY = 'nightly';
/** The folder 10db writes inside the one the builder picked, so its files stay apart from theirs. */
const BACKUP_FOLDER = '10db Backup';
const DATABASE_FOLDER = 'database';
const NOTES_FOLDER = 'notes';
const PROBE_FILE = '.10db-write-check';

/**
 * The folder can't take the copy: not absolute, not a folder, not a Drive folder found here, or not writable.
 * An invalid DomainError, so the API answers 400 with the message.
 */
export class OffsiteFolderRefused extends DomainError {
  override readonly name = 'OffsiteFolderRefused';
  constructor(message: string) {
    super('invalid', message);
  }
}

export interface OffsiteBackup {
  status(): OffsiteBackupStatus;
  /** Saves the folder (null turns the copy off) and, for a folder, starts a copy of the newest nightly backup. */
  setFolder(folder: string | null): OffsiteBackupStatus;
  /** Copies the local backup and the notes folder to the chosen folder and records how it went. Never throws. */
  run(localBackup: string): Promise<void>;
}

const StoredFolder = z.string().min(1);

const realpathOrSelf = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** True when `a` is `b` or lies inside it. */
const within = (a: string, b: string): boolean =>
  a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function createOffsiteBackup(deps: {
  readonly state: StateStore;
  readonly builderHome: string;
  readonly dataDir: string;
  readonly backupsDir: string;
  readonly clock: Clock;
  readonly logger: Logger;
  /** How many database copies the folder keeps. */
  readonly keep: number;
  readonly sqliteBinding?: string;
  readonly alert?: OffsiteAlert;
}): OffsiteBackup {
  const notesFolder = join(deps.builderHome, 'Agents', 'notes');
  // One copy at a time: a folder chosen during the nightly run waits for it.
  let queue: Promise<void> = Promise.resolve();

  const folder = (): string | null => {
    const parsed = StoredFolder.safeParse(getAppSetting(deps.state.db, OffsiteSetting.Folder));
    return parsed.success ? parsed.data : null;
  };

  const last = (): OffsiteCopyResult | null => {
    const parsed = OffsiteCopyResult.safeParse(getAppSetting(deps.state.db, OffsiteSetting.Last));
    return parsed.success ? parsed.data : null;
  };

  const status = (): OffsiteBackupStatus => ({
    folder: folder(),
    found: findGoogleDriveFolders(deps.builderHome),
    notesFolder,
    last: last(),
  });

  const changed = (ctx: WriteContext, key: string): void => {
    ctx.emit({
      type: EventType.SettingsChanged,
      entityType: 'app_setting',
      entityId: key,
      data: {},
    });
  };

  const failures = (): number => {
    const parsed = z
      .number()
      .int()
      .nonnegative()
      .safeParse(getAppSetting(deps.state.db, OffsiteSetting.Failures));
    return parsed.success ? parsed.data : 0;
  };

  const record = (result: OffsiteCopyResult): void => {
    const failed = result.ok ? 0 : failures() + 1;
    deps.state.write((ctx) => {
      setAppSetting(ctx, OffsiteSetting.Last, result);
      changed(ctx, OffsiteSetting.Last);
      if (failed === 0) deleteAppSetting(ctx, OffsiteSetting.Failures);
      else setAppSetting(ctx, OffsiteSetting.Failures, failed);
    });
    try {
      if (failed === 0) deps.alert?.clear();
      else if (failed >= OFFSITE_FAILURES_BEFORE_ALERT)
        deps.alert?.raise(failed, result.message ?? '');
    } catch (error) {
      deps.logger.warn({ err: error }, 'the off-Mac backup alert could not be updated');
    }
  };

  const refuseUnless = (chosen: string): void => {
    if (!isAbsolute(chosen)) throw new OffsiteFolderRefused(`${chosen} is not a full path.`);
    const isDir = ((): boolean => {
      try {
        return statSync(chosen).isDirectory();
      } catch {
        return false;
      }
    })();
    if (!isDir) throw new OffsiteFolderRefused(`${chosen} is not a folder on this Mac.`);
    const real = realpathOrSelf(chosen);
    if (!findGoogleDriveFolders(deps.builderHome).some((f) => realpathOrSelf(f.path) === real))
      throw new OffsiteFolderRefused(`${chosen} is not a Google Drive folder found on this Mac.`);
    for (const own of [deps.dataDir, notesFolder].map(realpathOrSelf)) {
      if (within(real, own) || within(own, real))
        throw new OffsiteFolderRefused(`${chosen} holds or is inside ${own}, which it would copy.`);
    }
    try {
      const target = join(chosen, BACKUP_FOLDER);
      mkdirSync(target, { recursive: true });
      const probe = join(target, PROBE_FILE);
      writeFileSync(probe, '');
      rmSync(probe, { force: true });
    } catch (error) {
      throw new OffsiteFolderRefused(`10db can't write in ${chosen}: ${messageOf(error)}`);
    }
  };

  const copyNotes = async (target: string): Promise<string | null> => {
    let root: string;
    try {
      root = await realpath(notesFolder);
    } catch {
      return `No notes folder at ${notesFolder}; only the database was copied.`;
    }
    // A link could reach anywhere on the Mac, so only the notes folder's own files leave it.
    await cp(root, join(target, NOTES_FOLDER), {
      recursive: true,
      force: true,
      preserveTimestamps: true,
      filter: async (src) => src === root || !(await lstat(src)).isSymbolicLink(),
    });
    return null;
  };

  const copy = async (localBackup: string): Promise<void> => {
    const chosen = folder();
    if (chosen === null) return;
    const at = deps.clock.now();
    const scrubbed = join(deps.backupsDir, partialFileName(OFFSITE));
    let database: string | null = null;
    try {
      // Never made here: a missing folder is Drive not running or the folder moved, not a folder to create.
      const there = await stat(chosen).then(
        (s) => s.isDirectory(),
        () => false,
      );
      if (!there) throw new Error(`${chosen} is not there. Is Google Drive running?`);
      const target = join(chosen, BACKUP_FOLDER);
      const databases = join(target, DATABASE_FOLDER);
      await mkdir(databases, { recursive: true });
      copyWithoutSecrets(
        localBackup,
        scrubbed,
        deps.sqliteBinding === undefined ? {} : { nativeBinding: deps.sqliteBinding },
      );
      const partial = join(databases, partialFileName(OFFSITE));
      await copyFile(scrubbed, partial);
      const file = join(databases, backupFileName(OFFSITE, at));
      await rename(partial, file);
      database = file;
      const pruned = pruneBackups(databases, OFFSITE, deps.keep, file);
      if (pruned.failed.length > 0)
        deps.logger.warn({ failed: pruned.failed }, 'old off-Mac backups could not be removed');
      const note = await copyNotes(target);
      record({ at: at.toISOString(), ok: true, message: note, database });
    } catch (error) {
      deps.logger.warn({ err: error, folder: chosen }, 'the off-Mac backup copy failed');
      record({ at: at.toISOString(), ok: false, message: messageOf(error), database });
    } finally {
      rmSync(scrubbed, { force: true });
    }
  };

  const run = (localBackup: string): Promise<void> => {
    const next = queue.then(() => copy(localBackup));
    // copy never rejects; the catch keeps a future change from wedging the queue.
    queue = next.catch(() => undefined);
    return queue;
  };

  return {
    status,
    setFolder(chosen) {
      if (chosen !== null) refuseUnless(chosen);
      deps.state.write((ctx) => {
        if (chosen === null) deleteAppSetting(ctx, OffsiteSetting.Folder);
        else setAppSetting(ctx, OffsiteSetting.Folder, chosen);
        // A different folder starts the count again: its failures are not the old one's.
        deleteAppSetting(ctx, OffsiteSetting.Failures);
        changed(ctx, OffsiteSetting.Folder);
      });
      try {
        deps.alert?.clear();
      } catch (error) {
        deps.logger.warn({ err: error }, 'the off-Mac backup alert could not be cleared');
      }
      const newest = chosen === null ? null : newestBackup(deps.backupsDir, NIGHTLY);
      if (newest !== null) void run(newest);
      return status();
    },
    run,
  };
}
