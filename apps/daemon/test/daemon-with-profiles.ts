import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeMigratedDatabase } from '@10db/db';
import { startDaemon, type RunningDaemon } from '../src/daemon';
import { seedProfiles } from './seed-profiles';

/**
 * Starts a daemon and gives it the model profiles an account lists after a catalogue fetch. A test daemon
 * fetches nothing, and a task has no model to run on without them. A data directory with no database gets
 * a migrated copy first, so the daemon starts as it does on a restart instead of migrating a new file.
 * A daemon given no worktree root gets a temporary one, removed when it stops, so its worktrees never
 * land in the builder's `~/.10db/worktrees`.
 */
export async function startDaemonWithProfiles(
  options: Parameters<typeof startDaemon>[0],
): Promise<RunningDaemon> {
  const database = join(options.dataDir, '10db.sqlite');
  if (existsSync(options.dataDir) && !existsSync(database)) writeMigratedDatabase(database);
  const ownRoot =
    options.worktreeRoot === undefined ? mkdtempSync(join(tmpdir(), '10db-worktrees-')) : null;
  const running = await startDaemon(
    ownRoot === null ? options : { ...options, worktreeRoot: ownRoot },
  );
  seedProfiles(running.state);
  if (ownRoot === null) return running;
  return {
    ...running,
    stop: async () => {
      await running.stop();
      rmSync(ownRoot, { recursive: true, force: true });
    },
  };
}
