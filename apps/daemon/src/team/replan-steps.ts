import { StepRole, type WorkstreamStep } from '@10db/contracts';
import { hasRun } from './step-flow';

const ROLE_ORDER: readonly StepRole[] = Object.values(StepRole);
const order = (step: WorkstreamStep): number => ROLE_ORDER.indexOf(step.role);

export interface Replanned {
  readonly steps: WorkstreamStep[];
  /** Where the current step stands once the steps added ahead of it are in. */
  readonly stepIndex: number;
  /** The steps the run did not have before, in the order they run. */
  readonly added: WorkstreamStep[];
}

/**
 * The steps of a started task once its rigor, kinds or playbook changed, `planned` being what the task would
 * run now. A run's steps only grow: the step at `stepIndex` and every step before it stay, and so does every
 * step after it, a pending one taking its newly routed form when the plan still has it. A role the plan
 * wants that no step plays is added: after the current step when it follows the current role, and just
 * before it when it comes first and the build has not finished (a Plan Review ahead of a running Implement),
 * where `nextStepIndex` enters it before the run moves on. `why` says on each added step's reason why it is
 * there.
 */
export function replanSteps(
  steps: readonly WorkstreamStep[],
  stepIndex: number,
  planned: readonly WorkstreamStep[],
  why: (role: StepRole) => string,
): Replanned {
  const current = steps[stepIndex];
  if (current === undefined) return { steps: [...steps], stepIndex, added: [] };
  const taken = new Set<StepRole>(steps.map((s) => s.role));
  const marked = (s: WorkstreamStep): WorkstreamStep => ({
    ...s,
    reason: `${why(s.role)}; ${s.reason}`,
  });
  const missing = planned.filter((s) => !taken.has(s.role)).map(marked);
  const buildDone = order(current) > ROLE_ORDER.indexOf(StepRole.Implement);
  const ahead = buildDone ? [] : missing.filter((s) => order(s) < order(current));
  const behind = missing.filter((s) => order(s) > order(current));
  const later = steps
    .slice(stepIndex + 1)
    .map((s) => (hasRun(s) ? s : (planned.find((p) => p.role === s.role) ?? s)));
  const rest = [...later, ...behind].sort((a, b) => order(a) - order(b));
  return {
    steps: [...steps.slice(0, stepIndex), ...ahead, current, ...rest],
    stepIndex: stepIndex + ahead.length,
    added: [...ahead, ...behind],
  };
}
