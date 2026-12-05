import {
  isTerminal,
  PassCopyState,
  type PassDto,
  type QueueWait,
  type WorkstreamId,
} from '@10db/contracts';
import { latestWorkstreamOf, openCopySetupTasks, type DbReader } from '@10db/db';

/** What a run waits for in the queue, as the scheduler last found it; undefined when nothing holds it. */
export type RunWaitOf = (id: WorkstreamId) => QueueWait | undefined;

/** The copy states on the way to ready in which a step may wait on a run of the queue. */
const ON_THE_WAY: ReadonlySet<PassCopyState> = new Set([
  PassCopyState.Making,
  PassCopyState.Starting,
  PassCopyState.SettingUp,
  PassCopyState.PuttingBack,
]);

/**
 * What holds the pass's copy back in the queue: the wait of its setup session's run, the one run a copy
 * step waits on, while the copy is on its way to ready. Null when the copy is not on its way or the run
 * waits for nothing, so the card says the step is working only while it is.
 */
export function copyWaitOf(db: DbReader, pass: PassDto, waitOf: RunWaitOf): QueueWait | null {
  if (!ON_THE_WAY.has(pass.copy.state)) return null;
  for (const taskId of openCopySetupTasks(db, pass.id)) {
    const run = latestWorkstreamOf(db, taskId);
    if (run === undefined || isTerminal(run.state)) continue;
    const wait = waitOf(run.id);
    if (wait !== undefined) return wait;
  }
  return null;
}
