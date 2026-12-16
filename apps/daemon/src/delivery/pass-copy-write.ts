import {
  BuilderOwns,
  clipText,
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

/** The step's name on the card: the progress bar's, with the file's setup action told from a setup session. */
const STEP_LABELS: Record<PassCopyStep, string> = {
  [PassCopyStep.Cut]: 'Copy',
  [PassCopyStep.Install]: 'Copy',
  [PassCopyStep.Setup]: 'Setup',
  [PassCopyStep.SetupAction]: 'Setup action',
  [PassCopyStep.App]: 'Start app',
  [PassCopyStep.PutBack]: 'Restore saved work',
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
    brief: {
      happened: clip(
        `The copy for "${pass.name}" stopped at ${step}, so its app and pictures are not ready.`,
      ),
      yours:
        failedStep === PassCopyStep.PutBack
          ? 'Your saved edits are still kept. Try Again restores them in this copy before page work starts.'
          : 'The step runs a command from your project, so the fix is in your repository or its Settings, which only you can change.',
      did: [clip(problem ?? `Ran ${step} in the copy, and it stopped.`)],
      ifLeft: 'Stays here, and the pass stays without a running copy until you press Try Again.',
    },
  };
}

/** The longest line a brief's `happened` and `did` allow. */
const BRIEF_LINE_MAX = 200;

function clip(line: string): string {
  return clipText(line, BRIEF_LINE_MAX);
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
