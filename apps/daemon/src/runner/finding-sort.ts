import {
  fixedCriterion,
  JudgeBudget,
  JudgeDecision,
  JudgeOutcome,
  StepRole,
  TITLE_MAX,
  Verdict,
  type FindingFollowUp,
  type ProjectId,
  type StepFinding,
  type StepResult,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { findOpenTaskByCriterion, getTask, insertFollowUpTask, type WriteContext } from '@10db/db';
import { oneLine } from '../folders';
import type { Judge, NoulQuestion } from '../judge';

type AssessRequest = Parameters<Judge['assess']>[0];

/** What a call's row records: every blocker can wait, or the work is sent back to be fixed now. */
export const FindingSortAnswer = { FollowUp: 'follow_up', FixNow: 'fix_now' } as const;
export type FindingSortAnswer = (typeof FindingSortAnswer)[keyof typeof FindingSortAnswer];

/**
 * The blockers the judge may sort: those a Review or QA rejection named. None when there is nothing to ask: a
 * result that named none, or one naming a new security or data-loss problem, which is always fixed now.
 */
export function sortableBlockers(
  role: StepRole,
  result: StepResult | null,
): readonly StepFinding[] {
  if (role !== StepRole.Review && role !== StepRole.Qa) return [];
  if (result?.verdict !== Verdict.Reject) return [];
  const blockers = (result.findings ?? []).filter((f) => f.blocking);
  return blockers.some((f) => f.newRisk !== null) ? [] : blockers;
}

/** The rejection as the judge reads it: structured fields, never the change. */
export interface FindingSortSubject {
  readonly workstreamId: WorkstreamId;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly description: string;
  readonly criteria: readonly string[];
  readonly blockers: readonly StepFinding[];
}

const questionFor = (number: number): NoulQuestion => ({
  instructions: `A reviewer blocked the task's change on finding ${String(number)} in \`findings\`. Can it wait for a follow-up task while the change ships as it is? A finding can't wait when it means an acceptance criterion is not met, the change is broken, or data or security would be harmed once it shipped.`,
  criteria: {
    true: 'It can wait for a follow-up.',
    false: 'It has to be fixed before the change ships.',
  },
});

/**
 * Asks of each blocker whether it can wait. One finding that can't sends the whole rejection back, so the call's
 * row records the least likely of them.
 */
export function findingSortRequest(
  subject: FindingSortSubject,
  signal: AbortSignal,
): AssessRequest {
  const asked = subject.blockers.map((_, i) => ({ id: `follow_up_${String(i)}`, number: i + 1 }));
  return {
    decision: JudgeDecision.FindingSort,
    state: {
      task: { title: subject.title, description: subject.description },
      criteria: subject.criteria,
      findings: subject.blockers.map((f, i) => ({
        number: i + 1,
        location: f.location,
        text: f.text,
      })),
    },
    questions: Object.fromEntries(asked.map((q) => [q.id, questionFor(q.number)])),
    read: (probabilities, floor) => {
      // An unanswered question is no evidence either way.
      const lowest = Math.min(...asked.map((q) => probabilities[q.id] ?? 0.5));
      if (lowest >= floor)
        return {
          answer: FindingSortAnswer.FollowUp,
          confidence: lowest,
          outcome: JudgeOutcome.Acted,
        };
      return {
        answer: FindingSortAnswer.FixNow,
        confidence: 1 - lowest,
        outcome: 1 - lowest >= floor ? JudgeOutcome.Acted : JudgeOutcome.BelowFloor,
      };
    },
    budget: JudgeBudget.Unattended,
    workstreamId: subject.workstreamId,
    taskId: subject.taskId,
    projectId: subject.projectId,
    signal,
  };
}

/** A rejection every blocker of which the judge sorted as a follow-up. */
export interface FindingSort {
  readonly role: StepRole;
  readonly blockers: readonly StepFinding[];
  readonly confidence: number;
}

/**
 * Files one Icebox follow-up for each blocker. A finding an open task of the project already carries is not
 * filed again, so a step that ran twice names the same tasks.
 */
export function fileFindingFollowUps(
  ctx: WriteContext,
  sourceId: TaskId,
  sort: FindingSort,
): FindingFollowUp[] {
  const { projectId } = getTask(ctx.tx, sourceId);
  const filed = new Map<TaskId, FindingFollowUp>();
  for (const finding of sort.blockers) {
    const criterion = fixedCriterion(finding.text);
    const task =
      findOpenTaskByCriterion(ctx.tx, projectId, sourceId, criterion) ??
      insertFollowUpTask(ctx, sourceId, {
        title: oneLine(finding.text, TITLE_MAX) || 'A finding of a review',
        description: [
          `The ${sort.role === StepRole.Qa ? 'QA' : 'review'} step blocked on this. The judge sorted it as a follow-up (confidence ${sort.confidence.toFixed(2)}), so the work was not sent back.`,
          ...(finding.location === null ? [] : ['', `Where: ${finding.location}`]),
          '',
          finding.text,
        ].join('\n'),
        acceptanceCriteria: [criterion],
      });
    filed.set(task.id, { taskId: task.id, title: task.title });
  }
  return [...filed.values()];
}
