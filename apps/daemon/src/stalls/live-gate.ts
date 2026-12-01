import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkstreamId } from '@10db/contracts';
import { getProject, getWorkstreamRow, type DbReader } from '@10db/db';
import { processAlive } from '../sandbox';
import { gateLogDir, gateTimeoutFor } from '../verify';
import type { LiveGate } from './rules';

/**
 * The run's gate as it is now: set while the lane's gate process is recorded and still alive, with the
 * start of its newest log (a rerun of failing tests writes its own log). Null when no gate process runs,
 * or its log can't be read: the run then counts by its own activity alone. Whether the log grows says
 * nothing: a project's gate may write its own logs and print one line at the end.
 */
export function liveGateOf(
  db: DbReader,
  id: WorkstreamId,
  deps: { readonly dataDir: string; readonly gateTimeoutFloorMs: number },
): LiveGate | null {
  const row = getWorkstreamRow(db, id);
  if (row.gatePid === null || !processAlive(row.gatePid)) return null;
  const command = getProject(db, row.projectId).gateCommand;
  const dir = gateLogDir(deps.dataDir);
  let newest: { startedAt: number; lastWriteAt: number } | null = null;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.startsWith(`${id}-`)) continue;
      const { birthtimeMs, mtimeMs } = statSync(join(dir, name));
      // A file system that keeps no birth time answers 0; the first write is the nearest stand-in.
      const startedAt = birthtimeMs > 0 ? birthtimeMs : mtimeMs;
      if (newest === null || mtimeMs > newest.lastWriteAt)
        newest = { startedAt, lastWriteAt: mtimeMs };
    }
  } catch {
    return null;
  }
  if (newest === null) return null;
  return {
    startedAt: new Date(newest.startedAt).toISOString(),
    // The limit the runner gave the gate, from the project's gate command's history. A step's own
    // check command may have had the floor instead; the runner kills the gate at its own limit, so
    // this one only matters for a gate that outlived it.
    timeoutMs:
      command === null
        ? deps.gateTimeoutFloorMs
        : gateTimeoutFor(db, row.projectId, command, deps.gateTimeoutFloorMs),
  };
}
