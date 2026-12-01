import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkstreamId } from '@10db/contracts';

/**
 * The number of a run's next gate, which names its log (`<run id>-<number>.log`, and `-rerun` for its
 * failing-test rerun). It is one past the gates that left evidence and past every log already on disk: a
 * gate stopped before it recorded anything leaves a log but no evidence, and a rerun that reused its
 * name would keep that file's creation time, which the stall sweep counts a live gate's age from.
 */
export function nextGateRun(logDir: string, id: WorkstreamId, evidenced: number): number {
  let highest = evidenced;
  try {
    for (const name of readdirSync(logDir)) {
      const match = new RegExp(`^${id}-(\\d+)(?:-rerun)?\\.log$`).exec(name);
      if (match?.[1] !== undefined) highest = Math.max(highest, Number(match[1]));
    }
  } catch {
    // No log directory yet: no log is on disk.
  }
  return highest + 1;
}

/** The directory of every run's gate logs under the data dir. */
export function gateLogDir(dataDir: string): string {
  return join(dataDir, 'logs', 'gate');
}
