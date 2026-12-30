import { z } from 'zod';
import { AgentClient } from './agent-client';
import { CardDecider } from './card-decider';
import { Notice } from './entities';
import { AccountId, ProjectId, TaskId, WorkstreamId } from './ids';
import { isProjectSetting, type ProjectSetting } from './project-settings';

/** Rows on one Activity page when the query names no size. */
export const ACTIVITY_PAGE_SIZE = 50;
/** The most rows one Activity page may ask for. */
export const ACTIVITY_PAGE_SIZE_MAX = 100;
/** Identical notices with one key inside this window show as one Activity row with a count. */
export const ACTIVITY_GROUP_WINDOW_MS = 10 * 60_000;
/** The same for what an agent changed, whose row keeps what each change touched. */
export const AGENT_GROUP_WINDOW_MS = 60_000;

/** What the key of a notice starts with when an agent answered a card the builder let agents answer; its card's id follows. */
export const DELEGATED_ANSWER_KEY = 'delegated-answer:';

const WATCHPOINT_NOTICE_KEY = 'watchpoint:';

/** The key of the notice that says what a run touched under the builder's watchpoints. */
export const watchpointNoticeKey = (run: WorkstreamId): string => `${WATCHPOINT_NOTICE_KEY}${run}`;

/** The run a watchpoint's notice is about, whose reading holds the files and the reviewer's checks; null for any other. */
export function watchedRunOf(key: string): WorkstreamId | null {
  if (!key.startsWith(WATCHPOINT_NOTICE_KEY)) return null;
  const run = WorkstreamId.safeParse(key.slice(WATCHPOINT_NOTICE_KEY.length));
  return run.success ? run.data : null;
}

/** The entity a notice.posted event is filed under: its task, else its project, else the app. */
export const NoticeEntity = { Task: 'task', Project: 'project', App: 'app' } as const;
export type NoticeEntity = (typeof NoticeEntity)[keyof typeof NoticeEntity];

/** The entity id of a notice that belongs to no project or task. */
export const APP_ENTITY_ID = 'app';

/**
 * The rules whose decisions Activity shows, each with its stable key (what Ask Me Next Time names) and the name a
 * row gives it. A new rule that decides for the builder adds a key and a name here.
 */
export const DecisionRule = {
  StrayWrite: 'stray-write',
  MoveBack: 'move-back-after-limit',
  ClaimDeadlock: 'claim-deadlock',
  StuckRun: 'stuck-run',
  MergedWorktree: 'merged-worktree',
  WorktreeLeftovers: 'worktree-leftovers',
  PlanReviewStep: 'plan-review-step',
  ProposalFiled: 'proposal-filed',
  PlanGoesAhead: 'plan-goes-ahead',
  MigrateAfterLanding: 'migrate-after-landing',
  SignInRepair: 'sign-in-repair',
  IceboxRetired: 'icebox-retired',
} as const;
export type DecisionRule = (typeof DecisionRule)[keyof typeof DecisionRule];

export const DECISION_RULE_NAMES: Record<DecisionRule, string> = {
  [DecisionRule.StrayWrite]: 'A write outside every claim, left to be committed',
  [DecisionRule.MoveBack]: 'A project moved back after its account’s limit reset',
  [DecisionRule.ClaimDeadlock]: 'A claim deadlock, ended by the later task yielding',
  [DecisionRule.StuckRun]: 'A stuck run, restarted once from its handoff',
  [DecisionRule.MergedWorktree]: 'A merged hand-made worktree, removed with its branch kept',
  [DecisionRule.WorktreeLeftovers]: 'A finished worktree’s files, saved before it was removed',
  [DecisionRule.PlanReviewStep]: 'A planner’s ask for review, run as a Plan Review step',
  [DecisionRule.ProposalFiled]: 'A lane’s proposal, filed as a task without a card',
  [DecisionRule.PlanGoesAhead]: 'A plan that needs nothing from you, built after its review',
  [DecisionRule.MigrateAfterLanding]: 'A landing’s migrations, applied to your dev database',
  [DecisionRule.SignInRepair]: 'A sign-in that failed the same way twice, repaired by a task',
  [DecisionRule.IceboxRetired]: 'Tasks 10db filed that nobody touched, removed from the Icebox',
};

/** One field an agent changed: what it held before, and what the agent set. */
const ChangedField = z.strictObject({
  field: z.custom<ProjectSetting>((field) => typeof field === 'string' && isProjectSetting(field)),
  was: z.json(),
  set: z.json(),
});
export type ChangedField = z.infer<typeof ChangedField>;

/** A move 10db can take back, with what the daemon needs to do it. */
export const UndoAction = z.discriminatedUnion('kind', [
  /** Moves a project to an account: the one it was on before 10db moved it. */
  z.strictObject({
    kind: z.literal('move_project'),
    projectId: ProjectId,
    accountId: AccountId,
  }),
  /** Forgets a claim deadlock's yield between two tasks, so their next deadlock counts as the first. */
  z.strictObject({
    kind: z.literal('forget_claim_deadlock'),
    a: WorkstreamId,
    b: WorkstreamId,
  }),
  /** Cancels the task 10db started to repair a project's picture sign-in. */
  z.strictObject({
    kind: z.literal('cancel_sign_in_repair'),
    projectId: ProjectId,
    taskId: TaskId,
  }),
  /** Makes a removed hand-made worktree again at its path on its kept branch, with its saved files. */
  z.strictObject({
    kind: z.literal('restore_worktree'),
    projectId: ProjectId,
    path: z.string().min(1),
    branch: z.string().min(1),
    /** Where its ignored files were saved; null when it held none. */
    keptDir: z.string().min(1).nullable(),
  }),
  /** Puts the untouched tasks 10db retired back in the project's Icebox. */
  z.strictObject({
    kind: z.literal('restore_tasks'),
    projectId: ProjectId,
    taskIds: z.array(TaskId).min(1),
  }),
  /** Puts back the project settings an agent changed, while each still holds what the agent set. */
  z.strictObject({
    kind: z.literal('restore_project_fields'),
    projectId: ProjectId,
    fields: z.array(ChangedField).min(1),
  }),
]);
export type UndoAction = z.infer<typeof UndoAction>;

/** Who did what a notice reports: a rule or the judge, deciding for the builder, or an agent over the API. */
export const NoticeDecider = {
  Rule: CardDecider.Rule,
  Judge: CardDecider.Judge,
  Agent: 'agent',
} as const;
export type NoticeDecider = (typeof NoticeDecider)[keyof typeof NoticeDecider];

/** Whether it can be taken back. What changed nothing, or can't be reversed, is `final` and says why. */
const NoticeUndo = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('undoable'), action: UndoAction }),
  z.strictObject({ state: z.literal('final'), reason: z.string().min(1).max(200) }),
]);

/** A decision 10db made for the builder. */
export const DecisionForYou = z.strictObject({
  by: z.enum([NoticeDecider.Rule, NoticeDecider.Judge]),
  rule: z.enum(DecisionRule),
  /** The judge's confidence, 0 to 1; null for a rule. */
  confidence: z.number().min(0).max(1).nullable(),
  undo: NoticeUndo,
});
export type DecisionForYou = z.infer<typeof DecisionForYou>;

/** What an agent changed over the API, by its own choice and never for the builder. */
export const AgentChange = z.strictObject({
  by: z.literal(NoticeDecider.Agent),
  /** The tool the agent said it runs in; null when it didn't say. */
  client: z.enum(AgentClient).nullable(),
  undo: NoticeUndo,
});
export type AgentChange = z.infer<typeof AgentChange>;

/** Who did what a notice reports, and how it can be taken back. */
export const NoticeDecision = z.discriminatedUnion('by', [DecisionForYou, AgentChange]);
export type NoticeDecision = z.infer<typeof NoticeDecision>;

/** The rule a notice names; null for an agent's change, and for a notice that reports no decision. */
export const decidingRule = (decision: NoticeDecision | undefined): DecisionRule | null =>
  decision === undefined || decision.by === NoticeDecider.Agent ? null : decision.rule;

/**
 * What a notice.posted event holds: a notice that asks the builder nothing, and where it was posted. A notice
 * that reports a decision 10db made for the builder, or an agent's change, carries it.
 */
export const NoticePostedData = z.strictObject({
  projectId: ProjectId.nullable(),
  taskId: TaskId.nullable(),
  key: Notice.shape.key,
  tone: Notice.shape.tone,
  line: Notice.shape.line,
  body: Notice.shape.body,
  decision: NoticeDecision.optional(),
});
export type NoticePostedData = z.infer<typeof NoticePostedData>;

/** `GET /activity/page`: filters and the cursor for one page of notices, newest first. */
export const ActivityPageQuery = z
  .strictObject({
    project: ProjectId.optional(),
    task: TaskId.optional(),
    /** Matches the line or the body; case-insensitive for ASCII. */
    q: z.string().trim().min(1).max(200).optional(),
    /** `true` keeps only what 10db decided for the builder, leaving out plain notices. */
    decided: z.literal('true').optional(),
    /** `true` keeps only what agents changed, and the cards they answered for the builder. */
    agents: z.literal('true').optional(),
    /** The previous page's `next`: only events with a lower seq are returned. */
    after: z.coerce.number().int().positive().optional(),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(ACTIVITY_PAGE_SIZE_MAX)
      .default(ACTIVITY_PAGE_SIZE),
  })
  .refine((q) => q.project === undefined || q.task === undefined, {
    error: 'project or task, not both',
  });
export type ActivityPageQuery = z.infer<typeof ActivityPageQuery>;

/** One Activity row: a notice, or the identical notices of one key folded into it. */
export const ActivityRow = NoticePostedData.extend({
  /** The newest grouped notice's event seq: the row's key. */
  seq: z.int().positive(),
  /** The newest grouped notice's time. */
  at: z.iso.datetime(),
  /** The oldest grouped notice's time. */
  firstAt: z.iso.datetime(),
  count: z.int().min(1),
  /** The decision's rule is set to ask for this row's project: its next occurrence is a card. */
  asking: z.boolean(),
  /** The row's decision was taken back, so Undo is no longer offered. */
  undone: z.boolean(),
});
export type ActivityRow = z.infer<typeof ActivityRow>;

/** The row an Undo or Ask Me Next Time names: the row's `seq`. */
export const ActivityRowRef = z.strictObject({ seq: z.int().positive() });
export type ActivityRowRef = z.infer<typeof ActivityRowRef>;

/**
 * Whether the Activity icon shows its dot: since when a rule was switched to asking or a ceiling was reached
 * that the builder has not looked at, or null.
 */
export const ActivityAttentionDto = z.strictObject({ since: z.iso.datetime().nullable() });
export type ActivityAttentionDto = z.infer<typeof ActivityAttentionDto>;

/** One page of Activity; `next` is the cursor for the following page, null at the end. */
export const ActivityPageDto = z.object({
  rows: z.array(ActivityRow),
  /** The title of each task the rows name, as it is now; a removed task has none. */
  taskTitles: z.record(TaskId, z.string()).default({}),
  next: z.int().positive().nullable(),
});
export type ActivityPageDto = z.infer<typeof ActivityPageDto>;
