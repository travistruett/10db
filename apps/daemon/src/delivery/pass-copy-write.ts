import {
  BuilderOwns,
  EventType,
  PassCopyState,
  PassCopyStep,
  Urgency,
  type PassDto,
  type PassId,
} from '@10db/contracts';
import { getProject, patchPassCopy, type PassCopyPatch, type WriteContext } from '@10db/db';
import { CardTier, decidedByBuilder } from '../inbox';
import type { Card } from './cards';
import { raiseIn, withdrawIn } from './context';

/** The step's name as the pass's progress bar shows it. */
const STEP_LABELS: Record<PassCopyStep, string> = {
  [PassCopyStep.Cut]: 'Copy',
  [PassCopyStep.Install]: 'Copy',
  [PassCopyStep.Setup]: 'Setup',
  [PassCopyStep.App]: 'Start app',
};

/** One card per pass for a copy that stopped at a step. */
function failedCopyFoldKey(passId: PassId): string {
  return `pass-copy-failed:${passId}`;
}

function failedCopyCard(pass: PassDto, projectName: string): Card {
  const { failedStep, problem, tail } = pass.copy;
  const step = failedStep === null ? 'a step' : `the ${STEP_LABELS[failedStep]} step`;
  const output = tail === null || tail.trim() === '' ? '' : `\n\nWhat it printed:\n${tail}`;
  return {
    title: `The copy of ${projectName} for "${pass.name}" stopped at ${step}`,
    body: `${problem ?? 'It stopped.'} Press Try Again on the pass once it is fixed.${output}`,
    foldKey: failedCopyFoldKey(pass.id),
    refresh: true,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'the copy moves on from failed, or goes' },
    decision: decidedByBuilder(BuilderOwns.YourHands),
  };
}

/**
 * Writes a copy patch and tells clients, in the caller's write. A copy that fails raises one card naming
 * the step; any other state it moves to (a Try Again, ready, gone) withdraws it.
 */
export function writeCopy(w: WriteContext, passId: PassId, patch: PassCopyPatch): void {
  const pass = patchPassCopy(w, passId, patch);
  w.emit({
    type: EventType.PassChanged,
    entityType: 'pass',
    entityId: passId,
    data: { projectId: pass.projectId, copyState: pass.copy.state },
  });
  if (patch.state === undefined) return;
  if (patch.state === PassCopyState.Failed)
    raiseIn(w, pass.projectId, failedCopyCard(pass, getProject(w.tx, pass.projectId).name));
  else withdrawIn(w, pass.projectId, [failedCopyFoldKey(passId)]);
}
