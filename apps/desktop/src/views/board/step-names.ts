import { StepRole } from '@10db/contracts';

/** A step by name, in Settings' words, wherever a run's steps are listed. */
export const STEP_LABEL: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Plan',
  [StepRole.PlanReview]: 'Plan Review',
  [StepRole.Implement]: 'Build',
  [StepRole.Review]: 'Review',
  [StepRole.Qa]: 'QA',
};
