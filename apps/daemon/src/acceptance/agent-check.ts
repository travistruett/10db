import {
  checkedTextOf,
  checklistTextOf,
  StepRole,
  StepStatus,
  Verdict,
  type WorkstreamStep,
} from '@10db/contracts';

/** What an agent wrote of trying one criterion itself. */
export interface AgentCheck {
  /** True when it checked it; false when it could not, and left it to the builder. */
  readonly checked: boolean;
  /** What it did and saw, or why it could not and how the builder checks it. */
  readonly words: string;
}

/**
 * What the run's agents last said of trying `criterion`: the newest build report or approving QA verdict with a line
 * for it, `Checked: <criterion> :: …` or `Checklist: <criterion> :: …`. Null when none has one. A report holding both
 * counts as not checked, and so does a run with a failed step, or whose review or QA ended refused: nobody stands
 * behind its claims.
 */
export function agentCheckOf(
  steps: readonly Pick<WorkstreamStep, 'role' | 'status' | 'result' | 'report'>[],
  criterion: string,
): AgentCheck | null {
  const refused = steps.some(
    (s) =>
      s.status === StepStatus.Failed ||
      ((s.role === StepRole.Review || s.role === StepRole.Qa) &&
        s.result?.verdict === Verdict.Reject),
  );
  for (const step of [...steps].reverse()) {
    const text =
      step.role === StepRole.Qa
        ? step.result?.summary
        : step.role === StepRole.Implement
          ? step.report?.summary
          : undefined;
    if (text === undefined) continue;
    const left = checklistTextOf(text, criterion);
    if (left !== null) return { checked: false, words: left };
    const saw = refused ? null : checkedTextOf(text, criterion);
    if (saw !== null) return { checked: true, words: saw };
  }
  return null;
}
