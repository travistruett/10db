import { appendFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { WorkstreamId } from '@10db/contracts';

/**
 * The number of a run's next gate, which names its log (`<run id>-<number>.log`, `-rerun` for its
 * failing-test rerun, `-held` for what a held run says while it waits to start). It is one past the
 * gates that left evidence and past every log already on disk: a gate stopped before it recorded
 * anything leaves a log but no evidence, a gate held until a restart leaves only its held note, and a
 * rerun that reused a name would keep that file's creation time, which the stall sweep counts a live
 * gate's age from.
 */
export function nextGateRun(logDir: string, id: WorkstreamId, evidenced: number): number {
  let highest = evidenced;
  try {
    for (const name of readdirSync(logDir)) {
      const match = new RegExp(`^${id}-(\\d+)(?:-rerun|-held)?\\.log$`).exec(name);
      if (match?.[1] !== undefined) highest = Math.max(highest, Number(match[1]));
    }
  } catch {
    // No log directory yet: no log is on disk.
  }
  return highest + 1;
}

/**
 * Where a run's note of being held goes. It is apart from the gate's own log (`<run id>-<number>.log`),
 * which a started gate truncates and whose creation time the stall sweep reads as the gate's age.
 */
export function heldGateLogPath(logDir: string, id: WorkstreamId, run: number): string {
  return join(logDir, `${id}-${String(run)}-held.log`);
}

/** Adds one line to a held run's note; a note that cannot be written never stops the gate. */
export function noteGateHeld(path: string, line: string): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${line}\n`);
  } catch {
    // The daemon log says the same.
  }
}

/** The directory of every run's gate logs under the data dir. */
export function gateLogDir(dataDir: string): string {
  return join(dataDir, 'logs', 'gate');
}
