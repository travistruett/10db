import type { DbReader, WorkstreamRow } from '@10db/db';
import { pause, type Clock } from '../clock';
import { GATE_FILES_POLL_MS } from '../delivery';
import type { Git } from '../git';
import { foreignOwner, type GateHoldOf } from './gate-foreign-owner';

export { GATE_FILES_POLL_MS };

type HoldGit = Pick<Git, 'changedPaths' | 'lastCommitOf'>;

/**
 * Waits until the files a gate failed on have been settled, or no run that can still settle them claims
 * them ('settled': the gate runs again), or `signal` aborts ('stopped'). A file that was uncommitted is settled
 * once it is committed or reverted. A file that was committed is settled only when it is committed again:
 * it is not uncommitted, so its not being uncommitted settles nothing. Every file must be settled.
 */
export async function waitForForeignFiles(
  deps: {
    readonly db: DbReader;
    readonly git: HoldGit;
    readonly clock: Clock;
    readonly holdOf: GateHoldOf;
  },
  input: {
    readonly row: Pick<WorkstreamRow, 'projectId' | 'taskId'>;
    readonly checkout: string;
    readonly paths: readonly string[];
    readonly signal: AbortSignal;
  },
): Promise<'settled' | 'stopped'> {
  const dirty = new Set(await deps.git.changedPaths(input.checkout).catch(() => []));
  // What each file was when the hold began: uncommitted (null) or the commit that last wrote it.
  const was = new Map<string, string | null>();
  for (const path of input.paths) {
    was.set(
      path,
      dirty.has(path) ? null : await deps.git.lastCommitOf(input.checkout, path).catch(() => null),
    );
  }
  for (;;) {
    if (!(await pause(deps.clock, GATE_FILES_POLL_MS, input.signal))) return 'stopped';
    if (foreignOwner(deps.db, input.row, input.paths, deps.holdOf) === null) return 'settled';
    // A folder git can't read is not known to be unsettled: the gate runs again and says.
    const changed = await deps.git.changedPaths(input.checkout).catch(() => null);
    if (changed === null) return 'settled';
    let settled = true;
    for (const path of input.paths) {
      // Edited again and not yet committed: its owner is still working on it.
      if (changed.includes(path)) {
        settled = false;
        continue;
      }
      const before = was.get(path) ?? null;
      if (before === null) continue;
      const now = await deps.git.lastCommitOf(input.checkout, path).catch(() => before);
      if (now === before) settled = false;
    }
    if (settled) return 'settled';
  }
}
