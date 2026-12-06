import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { writeMigratedDatabase } from '@10db/db';
import { startDaemon, type RunningDaemon } from '../src/daemon';
import { seedProfiles } from './seed-profiles';

/**
 * Starts a daemon and gives it the model profiles an account lists after a catalogue fetch. A test daemon
 * fetches nothing, and a task has no model to run on without them. A data directory with no database gets
 * a migrated copy first, so the daemon starts as it does on a restart instead of migrating a new file.
 */
export async function startDaemonWithProfiles(
  options: Parameters<typeof startDaemon>[0],
): Promise<RunningDaemon> {
  const database = join(options.dataDir, '10db.sqlite');
  if (existsSync(options.dataDir) && !existsSync(database)) writeMigratedDatabase(database);
  const running = await startDaemon(options);
  seedProfiles(running.state);
  return running;
}
