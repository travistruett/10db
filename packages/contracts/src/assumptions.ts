import { z } from 'zod';
import { AssumptionId, InboxItemId, ProjectId, TaskId, WorkstreamId } from './ids';
import { QuestionCategory } from './states';

type ValueOf<T> = T[keyof T];

/**
 * How a lane's question ended. `answered`: nothing was assumed, or the words matched no option.
 * `delivered`: a one-way-door answer reached its held run. Neither counts in the override rate.
 */
export const AssumptionOutcome = {
  Open: 'open',
  Kept: 'kept',
  Overridden: 'overridden',
  /** An override of a run that had not landed, after an implement session was told of it: no change task. */
  OverriddenTold: 'overridden_told',
  Answered: 'answered',
  Delivered: 'delivered',
  Unanswered: 'unanswered',
} as const;
export type AssumptionOutcome = ValueOf<typeof AssumptionOutcome>;

/** The detail key of a question card whose lane went ahead on an option: that option's label. */
export const ASSUMED_OPTION_DETAIL = 'assumedOption';

/** Why a run ended holding only its branch on a question's card. */
export const HoldCause = { Blocked: 'blocked', OneWayDoor: 'one_way_door' } as const;
export type HoldCause = ValueOf<typeof HoldCause>;

/** A lane's question, the option it went ahead with, and how the builder's answer compared. */
export const AssumptionDto = z.object({
  id: AssumptionId,
  projectId: ProjectId,
  taskId: TaskId,
  workstreamId: WorkstreamId,
  category: z.enum(QuestionCategory),
  topic: z.string().nullable(),
  question: z.string().min(1),
  options: z.array(z.string().min(1)),
  /** The option the run went ahead with; null when nothing was assumed. */
  assumed: z.string().min(1).nullable(),
  /** How to undo the work if the answer is another option. */
  undo: z.string().nullable(),
  inboxId: InboxItemId,
  outcome: z.enum(AssumptionOutcome),
  answer: z.string().nullable(),
  /** The task an overriding answer filed. */
  changeTaskId: TaskId.nullable(),
  createdAt: z.iso.datetime(),
  answeredAt: z.iso.datetime().nullable(),
});
export type AssumptionDto = z.infer<typeof AssumptionDto>;

/** An assumption as a lane records it: the row before any answer. */
export const AssumptionInput = AssumptionDto.omit({
  id: true,
  outcome: true,
  answer: true,
  changeTaskId: true,
  createdAt: true,
  answeredAt: true,
});
export type AssumptionInput = z.infer<typeof AssumptionInput>;

/** A hint shown when writing a task: a kind of question whose answers often overturned the lane's guess. */
export const AuthoringPrompt = z.object({
  category: z.enum(QuestionCategory),
  topic: z.string().nullable(),
  overridden: z.int().min(0),
  answered: z.int().min(1),
  line: z.string().max(300),
});
export type AuthoringPrompt = z.infer<typeof AuthoringPrompt>;
