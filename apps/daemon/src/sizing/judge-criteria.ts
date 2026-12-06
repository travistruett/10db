import { createHash } from 'node:crypto';
import {
  JudgeDecision,
  JudgeOutcome,
  type CriterionMark,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import type { AssessAnswer, Judge, NoulQuestion } from '../judge';

type AssessRequest = Parameters<Judge['assess']>[0];

/** The reason on a mark whose criterion the judge has yet to read. */
export const NOT_CLASSIFIED_YET = 'not classified yet';

/** What the project can do about a criterion; the same shape the classifier's rules read. */
export interface CriteriaCapabilities {
  readonly pullRequestChecks: boolean;
  readonly judgeReady: boolean;
}

/** The judge's probabilities of yes for one criterion; an unanswered question is left out. */
export interface CriteriaReading {
  readonly judgeable?: number;
  readonly desk?: number;
  readonly product?: number;
}

/**
 * How criteria are marked, injected by the daemon so sizing never imports `acceptance/`: the rules' mark or null
 * when no rule places the criterion, and the judge's reading of the rest.
 */
export interface CriteriaClassifier {
  byRules(criterion: string, caps: CriteriaCapabilities): CriterionMark | null;
  byJudge(criterion: string, reading: CriteriaReading, floor: number): CriterionMark;
}

/** What a task's marks are made for: its criteria and what the project can do about them. */
export function criteriaFingerprint(
  criteria: readonly string[],
  caps: CriteriaCapabilities,
): string {
  return createHash('sha256')
    .update(JSON.stringify([criteria, caps.pullRequestChecks, caps.judgeReady]))
    .digest('hex');
}

const Question = { Judgeable: 'judgeable', Desk: 'desk', Product: 'product' } as const;
type Question = (typeof Question)[keyof typeof Question];

const questionId = (kind: Question, index: number): string => `${kind}_${String(index)}`;

function questionFor(kind: Question, criterion: string): NoulQuestion {
  switch (kind) {
    case Question.Judgeable:
      return {
        instructions: `Once the work is done, will its diff, the gate output and the build's report be enough to judge this acceptance criterion either way: ${criterion}? A criterion about a result no run of this task can show (a live run, a later measurement, the builder's own device) can't be judged from a change.`,
        criteria: {
          true: 'They will give enough to judge it.',
          false: "They won't give enough to judge it.",
        },
      };
    case Question.Desk:
      return {
        instructions: `Could the builder, at their desk with the app and the finished work, judge this criterion better than an agent working in a sandboxed copy of the repository: ${criterion}? A criterion about what many runs, a load or a later measurement show can't be judged better at a desk.`,
        criteria: {
          true: 'The builder could judge it better.',
          false: 'The builder could not judge it better.',
        },
      };
    case Question.Product:
      return {
        instructions: `Does settling this criterion need a product or taste call that only the builder can make, rather than more work or more proof: ${criterion}?`,
        criteria: {
          true: "It needs the builder's product call.",
          false: 'It needs work or proof, not a product call.',
        },
      };
  }
}

/** The questions for the criteria `open`, each keyed `<kind>_<position in all>`. */
function questionsFor(
  all: readonly string[],
  open: ReadonlySet<string>,
): Record<string, NoulQuestion> {
  const questions: Record<string, NoulQuestion> = {};
  all.forEach((criterion, index) => {
    if (!open.has(criterion)) return;
    for (const kind of Object.values(Question)) {
      questions[questionId(kind, index)] = questionFor(kind, criterion);
    }
  });
  return questions;
}

/** Each criterion's answers by its text, read from a call's probabilities. */
function readingsOf(
  all: readonly string[],
  open: ReadonlySet<string>,
  probabilities: Readonly<Record<string, number>>,
): Map<string, CriteriaReading> {
  const readings = new Map<string, CriteriaReading>();
  all.forEach((criterion, index) => {
    if (!open.has(criterion)) return;
    const reading: { judgeable?: number; desk?: number; product?: number } = {};
    for (const kind of Object.values(Question)) {
      const p = probabilities[questionId(kind, index)];
      if (p !== undefined) reading[kind] = p;
    }
    readings.set(criterion, reading);
  });
  return readings;
}

/** The task's words as the judge reads them: structured fields, never a change. */
export interface CriteriaTask {
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly description: string;
  readonly criteria: readonly string[];
}

/** How long the one call per task may take. */
export const CRITERIA_TIMEOUT_MS = 30_000;

/**
 * The request that asks the three questions of every criterion in `open`. Its row records how sure the answers
 * were: the least certain of them against the decision's floor.
 */
export function criteriaRequest(
  task: CriteriaTask,
  open: ReadonlySet<string>,
  signal: AbortSignal,
): { readonly request: AssessRequest; readonly open: ReadonlySet<string> } {
  const questions = questionsFor(task.criteria, open);
  return {
    open,
    request: {
      decision: JudgeDecision.CriteriaKind,
      state: {
        task: { title: task.title, description: task.description },
        criteria: task.criteria,
      },
      questions,
      read: (probabilities, floor) => {
        const certainty = Object.values(probabilities).map((p) => Math.max(p, 1 - p));
        const least = certainty.length === 0 ? 1 : Math.min(...certainty);
        return {
          answer: 'marked',
          confidence: least,
          outcome: least >= floor ? JudgeOutcome.Acted : JudgeOutcome.BelowFloor,
        };
      },
      timeoutMs: CRITERIA_TIMEOUT_MS,
      taskId: task.taskId,
      projectId: task.projectId,
      signal,
    },
  };
}

/** The judge's marks for the criteria asked; none when the call gave no answer. */
export function marksFromAnswer(
  classifier: CriteriaClassifier,
  task: CriteriaTask,
  open: ReadonlySet<string>,
  answer: AssessAnswer | null,
): Map<string, CriterionMark> {
  const marks = new Map<string, CriterionMark>();
  if (answer?.kind !== 'answered') return marks;
  for (const [criterion, reading] of readingsOf(task.criteria, open, answer.probabilities))
    marks.set(criterion, classifier.byJudge(criterion, reading, answer.floor));
  return marks;
}
