import type { NextAction } from './entities';
import { WorkstreamState } from './states';

/** The next actions of a run that ended holding only its branch (`endedOnBranch`), for a query's `IN`. */
export const BRANCH_HOLD_ACTIONS = ['held', 'builder_review', 'plan_approval'] as const;

/**
 * A run that ended holding only its branch: state HELD, and a next action that names the one card
 * that moves it.
 */
export function endedOnBranch(row: {
  readonly state: WorkstreamState;
  readonly nextAction: NextAction;
}): boolean {
  if (row.state !== WorkstreamState.Held) return false;
  const kind = row.nextAction.kind;
  switch (kind) {
    case 'held':
    case 'builder_review':
    case 'plan_approval':
      return true;
    case 'start':
    case 'continue_from_handoff':
    case 'resume':
    case 'answer':
    case 'fix':
    case 'feedback':
    case 'uncommitted':
    case 'merge':
    case 'verify':
    case 'base_red':
    case 'revise':
    case 'pass_review':
      return false;
    default:
      return kind satisfies never;
  }
}
