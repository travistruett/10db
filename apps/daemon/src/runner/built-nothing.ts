import { StepRole } from '@10db/contracts';

/** Steps that judge built work; a plan review judges a plan, and nothing is built to ship yet. */
const JUDGES_BUILT_WORK: readonly StepRole[] = [StepRole.Review, StepRole.Qa];

/**
 * Whether a step that judges built work found a run that made no commits: its rejection at the
 * limit fails the run as "nothing built" rather than as an ordinary rejection.
 */
export function builtNothing(input: {
  readonly role: StepRole;
  readonly commits: number | null;
}): boolean {
  return JUDGES_BUILT_WORK.includes(input.role) && input.commits === 0;
}
