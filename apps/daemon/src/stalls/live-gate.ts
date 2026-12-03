import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectDto, WorkstreamId } from '@10db/contracts';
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
  const project = getProject(db, row.projectId);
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
    timeoutMs: Math.max(
      deps.gateTimeoutFloorMs,
      ...checkCommandsOf(project).map((command) =>
        gateTimeoutFor(db, row.projectId, command, deps.gateTimeoutFloorMs),
      ),
    ),
  };
}

/**
 * The commands the runner may be running as this project's gate: each step's check, the pre-check and
 * the full gate. The log doesn't say which one runs, and the runner kills it at its own command's limit,
 * so the longest of their limits is the latest the gate can still be within its own.
 */
function checkCommandsOf(
  project: Pick<ProjectDto, 'gateCommand' | 'changedCheckCommand' | 'precheckCommand'>,
): string[] {
  const commands = [project.gateCommand, project.changedCheckCommand, project.precheckCommand];
  return [...new Set(commands.filter((command) => command !== null))];
}
