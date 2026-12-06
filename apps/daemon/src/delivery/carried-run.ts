import {
  WorkstreamState as S,
  type NextAction,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  clearLease,
  getEvidence,
  getWorkstreamRow,
  insertEvidence,
  insertSystemNotice,
  patchWorkstream,
  releaseClaims,
  setWorkstreamNotice,
  transitionWorkstream,
  type WriteContext,
} from '@10db/db';
import { revertedWorkNote, revertedWorkNotice } from '../team';
import { laneBranchOf } from './lane-branch';

/** What a run that was held and could not go on in its own batch brings into the batch it is carried to. */
export interface CarriedRun {
  readonly from: WorkstreamId;
  readonly steps: readonly WorkstreamStep[];
  readonly stepIndex: number;
  /** Never resumes the held run's provider session: a new run starts in a new worktree. */
  readonly nextAction: NextAction;
  readonly attempt: number;
  /** The revert still on the old batch's branch that covers the run, told to its first session. */
  readonly revert: string | null;
  /** Called when the start is dropped before it wrote the run (a refused join, a restart): the held run needs its card. */
  readonly onDropped: () => void;
}

/**
 * Ends the held run a task is carried on from, in the write that inserts the run that takes its place, so
 * there is never a cancelled run without a successor or two runs for the task. False when the run is no
 * longer held (the answer was undone, or the run was cancelled since): nothing is carried then.
 */
export function endCarriedRun(w: WriteContext, carry: CarriedRun): boolean {
  const old = getWorkstreamRow(w.tx, carry.from);
  if (old.state !== S.Held) return false;
  transitionWorkstream(w, carry.from, {
    to: S.Cancelled,
    fence: null,
    patch: { currentSessionId: null },
    reason: 'carried on in a new run',
  });
  if (laneBranchOf(getWorkstreamRow(w.tx, carry.from)) === null) releaseClaims(w, carry.from);
  clearLease(w, carry.from);
  insertSystemNotice(w, old.taskId, 'The held run was carried on in a new run in a new batch.');
  return true;
}

/**
 * Puts the held run's place on the run just inserted for its task: its steps, step, next action and
 * attempts. A revert still on the old batch's branch is told to the first session as a retry tells
 * it (`revertedWorkNote`), when the run goes on from a handoff or a fix.
 */
export function shapeCarriedRun(w: WriteContext, id: WorkstreamId, carry: CarriedRun): void {
  const step = carry.steps[carry.stepIndex];
  let nextAction = carry.nextAction;
  if (carry.revert !== null && step !== undefined) {
    setWorkstreamNotice(w, id, revertedWorkNotice(carry.revert));
    const told = revertedWorkNote(carry.revert, step);
    if (nextAction.kind === 'fix') {
      // The builder's note and the revert reach the session as one.
      const earlier = getEvidence(w.tx, nextAction.evidenceId);
      const note = insertEvidence(w, {
        workstreamId: id,
        kind: 'builder',
        command: null,
        exitCode: null,
        summary: [earlier.summary, told].filter((p) => p !== '').join('\n\n'),
        logPath: null,
        commitShas: [],
      });
      nextAction = { kind: 'fix', evidenceId: note.id, providerSessionId: null };
    } else if (nextAction.kind === 'start' || nextAction.kind === 'continue_from_handoff') {
      const note = insertEvidence(w, {
        workstreamId: id,
        kind: 'builder',
        command: null,
        exitCode: null,
        summary: told,
        logPath: null,
        commitShas: [],
      });
      nextAction = { kind: 'fix', evidenceId: note.id, providerSessionId: null };
    }
  }
  patchWorkstream(w, id, null, {
    steps: [...carry.steps],
    stepIndex: carry.stepIndex,
    nextAction,
    attempt: carry.attempt,
    ...(step === undefined ? {} : { model: step.model, effort: step.effort }),
  });
}
