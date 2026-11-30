import { rigorTitle, StepRole, type Rigor, type WorkstreamStep } from '@10db/contracts';
import type { WorkstreamRow, WriteContext } from '@10db/db';
import { CardTier, postNotice } from '../inbox';

/** How a step is named where the builder reads why the run gained it. */
const STEP_NAME: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Plan',
  [StepRole.PlanReview]: 'Plan review',
  [StepRole.Implement]: 'Implement',
  [StepRole.Review]: 'Review',
  [StepRole.Qa]: 'QA',
};

/**
 * Why a step was added to a run under way, for its reason: the task's rigor now runs it (`byRigor`, the
 * roles the rigor's own row runs), or one of its kinds asks for it.
 */
export function addedStepWhy(
  rigor: Rigor,
  byRigor: readonly StepRole[],
): (role: StepRole) => string {
  return (role) =>
    byRigor.includes(role)
      ? `${STEP_NAME[role]} added: the task's rigor was raised to ${rigorTitle(rigor)}, which runs it`
      : `${STEP_NAME[role]} added: the task's kinds now ask for it`;
}

/**
 * Inside the write that gives a run under way the steps its new rigor or kinds add: one notice on the task,
 * shown in its drawer, naming each added step, where it runs and why.
 */
export function noteStepsAdded(
  ctx: WriteContext,
  row: WorkstreamRow,
  input: {
    readonly title: string;
    readonly steps: readonly WorkstreamStep[];
    readonly added: readonly WorkstreamStep[];
    readonly why: (role: StepRole) => string;
  },
): void {
  if (input.added.length === 0) return;
  const lines = input.added.map((step) => {
    const at = input.steps.indexOf(step);
    // A step ahead of one that has started runs before that one goes on.
    const resumes = input.steps.slice(at + 1).find((s) => s.startedAt !== null);
    const before = input.steps[at - 1];
    const where =
      resumes !== undefined
        ? `runs before ${STEP_NAME[resumes.role]} continues`
        : before !== undefined
          ? `runs after ${STEP_NAME[before.role]}`
          : 'runs first';
    return `- ${STEP_NAME[step.role]} ${where}. ${input.why(step.role)}.`;
  });
  const names = input.added.map((s) => STEP_NAME[s.role]).join(' and ');
  postNotice(ctx, {
    tier: CardTier.Notice,
    projectId: row.projectId,
    taskId: row.taskId,
    key: `steps-added:${row.id}`,
    tone: 'info',
    line: `${input.title} gained ${names}`,
    body: `The run under way now has the steps it lacked:\n\n${lines.join('\n')}`,
  });
}
