import { existsSync, rmSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { ConflictError, InvalidError, WorkstreamState } from '@10db/contracts';
import {
  copyWithoutSecrets,
  createStore,
  deleteAppSetting,
  latestHandoffForStep,
  listAppSettings,
  listWorkstreamRows,
  openDatabase,
  schema,
  setAppSetting,
  type TendbDatabase,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { resolveMovedOffsiteBackupCard } from '../inbox';
import { CLEAN_SHUTDOWN_KEY } from '../recovery';
import { nextActionOnAnotherAccount, outstandingFixEvidence } from '../runner';
import { backupFileName } from './backup-files';
import { backupDatabase } from './database-copy';
import { forgetOffsiteCopy } from './offsite';

/** The prefix of the app settings that record what a project's checkout was on this Mac. */
const CHECKOUT_PIN_PREFIX = 'checkout_pin.';

interface ExportDeps {
  readonly db: TendbDatabase;
  /** Where the scratch copy is made. */
  readonly backupsDir: string;
  readonly now: Date;
  readonly nativeBinding?: string;
}

/**
 * Removes from a copy what is only true on this Mac. A checkout pin names git folders by inode, a
 * conversation id names a transcript that stays behind, the off-Mac backup folder was chosen for this Mac,
 * and the next start must not read the copy, taken while runs were live, as a crash.
 */
function makePortable(file: string, deps: ExportDeps): void {
  const db = openDatabase(
    file,
    deps.nativeBinding === undefined ? {} : { nativeBinding: deps.nativeBinding },
  );
  try {
    createStore(db, () => deps.now).write((ctx) => {
      for (const { key } of listAppSettings(ctx.tx, CHECKOUT_PIN_PREFIX)) {
        deleteAppSetting(ctx, key);
      }
      forgetOffsiteCopy(ctx);
      resolveMovedOffsiteBackupCard(ctx);
      ctx.tx.update(schema.sessions).set({ providerSessionId: null }).run();
      ctx.tx.update(schema.conversations).set({ providerSessionId: null }).run();
      for (const row of listWorkstreamRows(ctx.tx, { states: Object.values(WorkstreamState) })) {
        const nextAction = nextActionOnAnotherAccount(
          row.nextAction,
          latestHandoffForStep(ctx.tx, row),
          outstandingFixEvidence(ctx.tx, row),
        );
        if (JSON.stringify(nextAction) === JSON.stringify(row.nextAction)) continue;
        ctx.tx
          .update(schema.workstreams)
          .set({ nextAction })
          .where(eq(schema.workstreams.id, row.id))
          .run();
      }
      setAppSetting(ctx, CLEAN_SHUTDOWN_KEY, { at: ctx.now });
    });
  } finally {
    db.$client.close();
  }
}

/** Writes one export file into `dir` while the daemon keeps running, and returns its path. */
export async function exportDatabase(deps: ExportDeps, dir: string): Promise<string> {
  if (!isAbsolute(dir) || !existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new InvalidError(`${dir} is not a folder. Pick a folder that exists.`);
  }
  const file = join(dir, backupFileName('export', deps.now));
  if (existsSync(file)) {
    throw new ConflictError(`${file} is already there. Try again in a moment.`);
  }
  const scratch = await backupDatabase(deps.db, deps.backupsDir, 'export-scratch', deps.now);
  try {
    makePortable(scratch, deps);
    copyWithoutSecrets(
      scratch,
      file,
      deps.nativeBinding === undefined ? {} : { nativeBinding: deps.nativeBinding },
    );
  } finally {
    for (const path of [scratch, `${scratch}-wal`, `${scratch}-shm`]) rmSync(path, { force: true });
  }
  return file;
}
