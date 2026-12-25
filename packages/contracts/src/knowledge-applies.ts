import { z } from 'zod';
import { DecisionId, PrincipleId, TaskId } from './ids';
import { KnowledgeItemKind } from './knowledge-api';
import { PartPath, WorkStage } from './knowledge-tags';
import { PrincipleKind } from './states';

// What Applies Here: which current records an agent gets for a place or for a task, and why.

/** The steps of a task a briefing differs by. */
export const TaskStage = z.enum([WorkStage.Planning, WorkStage.Building, WorkStage.Reviewing]);
export type TaskStage = z.infer<typeof TaskStage>;

/** The query of `GET /projects/:projectId/applies`: a folder or file, or a task at one of its steps. */
export const AppliesQuery = z.union([
  z.strictObject({ path: PartPath }),
  z.strictObject({ task: TaskId, stage: TaskStage }),
]);
export type AppliesQuery = z.infer<typeof AppliesQuery>;

const Because = {
  /** The record's words: a principle's statement, or a decision's question. */
  words: z.string(),
  /** Why it is in its group, in words. */
  because: z.string(),
  /** Whether it says where or for what it is meant; false for one that is for everything. */
  placed: z.boolean(),
};

export const AppliedRecord = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal(KnowledgeItemKind.Decision), id: DecisionId, ...Because }),
  z.object({
    kind: z.literal(KnowledgeItemKind.Principle),
    id: PrincipleId,
    principleKind: z.enum(PrincipleKind),
    ...Because,
  }),
]);
export type AppliedRecord = z.infer<typeof AppliedRecord>;

export const AppliesDto = z.object({
  /** Surely for this work. */
  applies: z.array(AppliedRecord),
  /** Perhaps for it: something that decides it isn't known. */
  might: z.array(AppliedRecord),
  /** Principles a more specific one on the same topic stands in for. */
  hidden: z.array(AppliedRecord),
  /** For this task, with no room in its briefing. A place has no briefing, so none are. */
  leftOut: z.array(AppliedRecord),
  /** Records that apply but reach a session only when it searches: far from the task's words, or background. */
  searchOnly: z.int().nonnegative(),
  /** Records that are for other work. */
  elsewhere: z.int().nonnegative(),
  /** Whether the repository has the path asked about; true for a task. */
  found: z.boolean(),
});
export type AppliesDto = z.infer<typeof AppliesDto>;
