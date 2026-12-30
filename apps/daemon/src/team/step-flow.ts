import {
  retryTargetAfterRejection,
  sendBackTarget,
  sendsBack,
  StepRole,
  StepStatus,
  ToolAccess,
  type WorkstreamStep,
} from '@10db/contracts';

// The desktop says what Retry will do from the same rules, so they live in contracts.
export { retryTargetAfterRejection, sendBackTarget };

type StepMove =
  | { readonly kind: 'advance'; readonly to: number }
  | { readonly kind: 'done' }
  | { readonly kind: 'send_back'; readonly to: number }
  | { readonly kind: 'no_result' };

/** A step that has run or been started is history, and a re-plan never drops or rewrites it. */
export function hasRun(step: WorkstreamStep): boolean {
  return (
    step.status !== StepStatus.Pending ||
    step.result !== null ||
    step.earlier.length > 0 ||
    step.startedAt !== null
  );
}

/**
 * The step the run enters once step `index` is finished, or -1 when none is left. A step before it that has
 * never run (one a rigor raised mid-run put ahead of the build) comes first; otherwise the next one.
 */
export function nextStepIndex(steps: readonly WorkstreamStep[], index: number): number {
  const skipped = steps.slice(0, index).findIndex((s) => !hasRun(s));
  if (skipped !== -1) return skipped;
  return index + 1 < steps.length ? index + 1 : -1;
}

/** What follows a finished step (spec §5.4). An implement step is finished once its gate passed. */
export function moveAfter(steps: readonly WorkstreamStep[], index: number): StepMove {
  const step = steps[index];
  if (!step) return { kind: 'done' };
  if (step.role !== StepRole.Implement) {
    if (!step.result) return { kind: 'no_result' };
    if (sendsBack(step.result)) return { kind: 'send_back', to: sendBackTarget(steps, index) };
  }
  const to = nextStepIndex(steps, index);
  return to === -1 ? { kind: 'done' } : { kind: 'advance', to };
}

/** When a step is entered, and how many sessions the workstream had run by then. */
export interface StepEntry {
  readonly now: string;
  readonly sessions: number;
}

/**
 * A step that runs again drops its result. One that gave a verdict is filed in `earlier` first, so
 * the builder can read every round a reviewer gave, not only the latest.
 */
const withResultFiled = (s: WorkstreamStep): WorkstreamStep =>
  s.result?.verdict ? { ...s, earlier: [...s.earlier, s.result] } : s;

/**
 * A build step's only result is the plan it wrote first, which the fix session builds on, so it is kept;
 * any other step entered again starts with none.
 */
const entered = (s: WorkstreamStep, entry: StepEntry): WorkstreamStep => ({
  ...withResultFiled(s),
  status: StepStatus.Running,
  result: s.role === StepRole.Implement ? s.result : null,
  startedAt: entry.now,
  sessionFloor: entry.sessions,
});

/** `to` of -1 finishes the last step without starting another. */
export function advanceSteps(
  steps: readonly WorkstreamStep[],
  from: number,
  to: number,
  entry: StepEntry,
): WorkstreamStep[] {
  return steps.map((s, i) => {
    if (i === from) return { ...s, status: StepStatus.Done };
    if (i === to) return entered(s, entry);
    return s;
  });
}

/**
 * The rejecting step keeps its notes for the rework; the target restarts with one more attempt. A
 * read-only target keeps its previous result, so it can see what the reviewer judged; the runner
 * accepts only a result a later session recorded.
 */
export function sendBackSteps(
  steps: readonly WorkstreamStep[],
  from: number,
  to: number,
  target: WorkstreamStep,
  entry: StepEntry,
): WorkstreamStep[] {
  return steps.map((s, i) => {
    // A step that sends the work back to itself restarts rather than waiting.
    if (i === to) {
      const restarted = { ...entered(target, entry), attempts: s.attempts + 1 };
      // A read-only target keeps its result, which is still its latest, so nothing is filed.
      return target.tools === ToolAccess.ReadOnly
        ? { ...restarted, result: target.result, earlier: target.earlier }
        : restarted;
    }
    if (i === from) return { ...s, status: StepStatus.Pending };
    return s;
  });
}

/** The implement step that fixes a failed check: the one the run is on, else the one before it; null without one. */
export function gateFixStep(steps: readonly WorkstreamStep[], index: number): number | null {
  const at = steps[index]?.role === StepRole.Implement ? index : sendBackTarget(steps, index);
  return steps[at]?.role === StepRole.Implement ? at : null;
}

/**
 * A retried workstream restarts its current step clean (no stale verdict, no counted attempts, no counted
 * endings without a verdict) in the same step. `sessions` is how many sessions the workstream has run.
 * It keeps `sessionFloor`, so the step still finds its own handoffs from before the retry.
 */
export function restartStep(
  steps: readonly WorkstreamStep[],
  index: number,
  now: string,
  sessions: number,
): WorkstreamStep[] {
  return steps.map((s, i) =>
    i === index
      ? {
          ...withResultFiled(s),
          status: StepStatus.Running,
          attempts: 0,
          result: null,
          startedAt: now,
          retryFloor: sessions,
        }
      : s,
  );
}

/**
 * One more send-back on the step whose rejection sent the work back, for the board's count, with the
 * review rounds the rigor allows now. A rejection that `joined` a fix already asked for is counted apart.
 */
export function countSendBack(
  steps: readonly WorkstreamStep[],
  from: number,
  by: { readonly reviewRounds: number; readonly joined: boolean },
): WorkstreamStep[] {
  const { reviewRounds, joined } = by;
  return steps.map((s, i) => {
    if (i !== from) return s;
    return joined
      ? { ...s, joinedFixes: (s.joinedFixes ?? 0) + 1, reviewRounds }
      : { ...s, sentBack: s.sentBack + 1, reviewRounds };
  });
}

/** A retry starts the attempts over, so no earlier send-back counts any more, the acceptance check's included; the rounds stay. */
export function clearSendBacks(steps: readonly WorkstreamStep[]): WorkstreamStep[] {
  return steps.map((s) => {
    if (s.sentBack === 0 && s.joinedFixes === undefined && s.acceptanceSentBack === undefined)
      return s;
    const cleared: WorkstreamStep = { ...s, sentBack: 0 };
    delete cleared.joinedFixes;
    delete cleared.acceptanceSentBack;
    return cleared;
  });
}

/** Marks the current step failed when its workstream fails. */
export function failStep(steps: readonly WorkstreamStep[], index: number): WorkstreamStep[] {
  return steps.map((s, i) => (i === index ? { ...s, status: StepStatus.Failed } : s));
}

/**
 * A step the builder's retry restarts: its fix is a fresh session that owes no step up for a send-back
 * that meant to resume the step's own session.
 */
export function withoutFixFresh(step: WorkstreamStep): WorkstreamStep {
  const { fixFresh, ...rest } = step;
  return fixFresh === undefined ? step : rest;
}
