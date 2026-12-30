import { z } from 'zod';
import { BuilderCall, MAX_BUILDER_CALLS } from './card-decider';
import { ModelSetting } from './catalogue';
import { WatchpointNotes } from './watchpoint-hit';
import { ModelProfileId, PersonaId, SessionId, TaskId } from './ids';
import { HyphenatedKey } from './keys';
import { Rigor } from './rigor';
import { Effort, StepRole, StepStatus, ToolAccess, Verdict } from './states';

/** Longest result a step may record: a plan or a review's notes. */
export const MAX_STEP_SUMMARY = 8000;

/**
 * The line 10db puts after a review's notes before the follow-up tasks that review filed, one per
 * line, so the builder reads them in the step's result.
 */
export const FOLLOW_UPS_HEADING = 'Follow-up tasks filed:';

/** Most findings one review step may record. */
export const MAX_STEP_FINDINGS = 30;

/** The kind of new problem a round-2 blocker may report without naming an earlier finding. */
export const NewRisk = { Security: 'security', DataLoss: 'data_loss' } as const;
export type NewRisk = (typeof NewRisk)[keyof typeof NewRisk];

/**
 * One finding of a review, sorted by the reviewer into blocking or not. From round 2 a blocker says why it
 * is in scope: it re-raises an earlier blocker (`earlier`, that blocker's number), the fix's own changes
 * caused it (`fromFix`), it is a new security or data-loss problem (`newRisk`), or it is an instance the
 * reviewer missed of a `class` already being fixed.
 */
export const StepFinding = z.object({
  blocking: z.boolean(),
  /**
   * The defect's class, a short name every instance of it shares; one finding is one instance. A result stored
   * without classes has none, not even a null.
   */
  class: HyphenatedKey.nullable().default(null),
  location: z.string().max(300).nullable().default(null),
  text: z.string().min(1).max(600),
  earlier: z.int().min(1).nullable().default(null),
  fromFix: z.boolean().default(false),
  newRisk: z.enum(NewRisk).nullable().default(null),
});
export type StepFinding = z.infer<typeof StepFinding>;

/** A task filed for one blocking finding the judge sorted as a follow-up. */
export const FindingFollowUp = z.object({
  taskId: TaskId,
  title: z.string().min(1),
});
export type FindingFollowUp = z.infer<typeof FindingFollowUp>;

/**
 * What a QA step said of a change's screens in place of a story that proves them: `unchanged`, nothing on
 * screen differs, so nothing is pictured; `waived`, it shows but no story can reach it. Destinations say each
 * in fixed words, apart from the QA verdict and the checks.
 */
export const PageAnswer = { Unchanged: 'unchanged', Waived: 'waived' } as const;
export type PageAnswer = (typeof PageAnswer)[keyof typeof PageAnswer];

export const StepResult = z.object({
  summary: z.string().min(1).max(MAX_STEP_SUMMARY),
  verdict: z.enum(Verdict).nullable(),
  /** The session that recorded it, so a nudge knows whether this session has finished its step. */
  sessionId: SessionId,
  at: z.iso.datetime(),
  /** A Review or QA step's check of each watchpoint file it read: ✓ or ⚠ and why. */
  watchpointNotes: WatchpointNotes.optional(),
  /** An approving QA step's answer on screens with no story; absent when it gave none. */
  pageAnswer: z.enum(PageAnswer).optional(),
  /**
   * A Plan step's calls its brief needs the builder for (empty when none), or a Plan Review's calls the plan
   * makes that its brief does not declare. Absent when the step did not say, which a plan's approval reads as
   * doubt.
   */
  builderCalls: z.array(BuilderCall).max(MAX_BUILDER_CALLS).optional(),
  /** A review's findings, each sorted into blocking or not. Absent on a result stored without them. */
  findings: z.array(StepFinding).max(MAX_STEP_FINDINGS).optional(),
  /** The run's newest own commit the review judged; absent when it had none or git failed. */
  head: z.string().optional(),
  /**
   * Set when the judge said every blocker of a rejection can wait: the verdict stays `reject`, and the work went on
   * without a send-back. Empty, since no task is filed for them; a result recorded when tasks were filed names
   * them. Absent on any other result.
   */
  followUps: z.array(FindingFollowUp).max(MAX_STEP_FINDINGS).optional(),
});
export type StepResult = z.infer<typeof StepResult>;

/**
 * What an implement step's last session wrote as its final message: the build's own account of what it
 * did, found and skipped. An implement step ends by ending its turn, so this is not a `result`; a build
 * that plans first keeps its plan there, and a review's verdict is a separate result on its own step.
 */
export const StepReport = z.object({
  summary: z.string().min(1).max(MAX_STEP_SUMMARY),
  sessionId: SessionId,
  at: z.iso.datetime(),
  /** The step's attempt that wrote it, 1 for the first: one more than its `attempts` then. Absent on an older row. */
  attempt: z.int().min(1).optional(),
});
export type StepReport = z.infer<typeof StepReport>;

/**
 * The build's report as a later step is handed it: the implementer's own account, which that step
 * weighs as evidence. `current` is false when the build ran again after writing it and wrote nothing.
 */
export const ImplementationReport = z.object({
  personaName: z.string(),
  summary: z.string().min(1).max(MAX_STEP_SUMMARY),
  sessionId: SessionId,
  at: z.iso.datetime(),
  /** Null on a report stored before attempts were kept. */
  attempt: z.int().min(1).nullable(),
  current: z.boolean(),
});
export type ImplementationReport = z.infer<typeof ImplementationReport>;

/** The follow-up task filed for the findings a task shipped with at the retry limit. */
export const ShippedAtLimit = z.object({
  followUpTaskId: TaskId,
  followUpTitle: z.string().min(1),
});
export type ShippedAtLimit = z.infer<typeof ShippedAtLimit>;

/**
 * Whether the fresh session a send-back falls back to still has to step up a model rung: `pending` when the
 * send-back meant to resume the step's own session, `done` once the step was escalated for it.
 */
export const FixFresh = { Pending: 'pending', Done: 'done' } as const;
export type FixFresh = (typeof FixFresh)[keyof typeof FixFresh];

/** One step of a workstream's resolved plan, fixed when the task starts. */
export const WorkstreamStep = z.object({
  role: z.enum(StepRole),
  personaId: PersonaId.nullable(),
  personaName: z.string(),
  tools: z.enum(ToolAccess),
  profileId: ModelProfileId.nullable(),
  model: z.string().min(1),
  effort: z.enum(Effort),
  need: z.number().min(0).max(100),
  /** What the router was asked for this step; null when nothing asked, so a stored step parses. */
  setting: ModelSetting.nullable().default(null),
  /**
   * The model was set by the builder on the task, not routed or taken from the playbook. A step with this set
   * and nothing to run on is refused at start instead of running on another model.
   */
  chosenByBuilder: z.boolean().default(false),
  /** Why this profile: the router's reason, a pin, a fallback or an escalation. */
  reason: z.string(),
  overBudget: z.boolean(),
  pinned: z.boolean(),
  status: z.enum(StepStatus),
  /** Times this step was sent back by a reviewer or failed its gate; 0 means it passed first time. */
  attempts: z.int().min(0),
  /** When the step last started, for display. */
  startedAt: z.iso.datetime().nullable(),
  /** Sessions the workstream had run when this step started; a handoff from one of them belongs to an earlier step. */
  sessionFloor: z.int().min(0),
  /**
   * Sessions the workstream had run when the builder last retried this step: a review's endings without
   * a verdict before it don't count against the rerun it gets by itself. Absent, the step was never retried.
   */
  retryFloor: z.int().min(0).optional(),
  result: StepResult.nullable(),
  /** An implement step's latest report (see `StepReport`); absent on any other step and until a session of it has ended. */
  report: StepReport.optional(),
  /** The reports that later sessions' reports replaced in `report`, oldest first. Absent until one was. */
  earlierReports: z.array(StepReport).optional(),
  /** Results this step kept when it ran again (a rejection it was sent back for), oldest first. */
  earlier: z.array(StepResult).default([]),
  /** Times this step's rejection sent the work back since the attempts last started over; a retry sets it to 0. */
  sentBack: z.int().min(0).default(0),
  /**
   * Times a rejection of this step joined a fix it had already asked for (`joinsFix`), which `sentBack` leaves
   * out; a retry clears it. Absent until one has.
   */
  joinedFixes: z.int().min(0).optional(),
  /**
   * The review rounds the task's rigor allowed when this reviewing step was last written, for the card's
   * "sent back N of R". The limit itself is read live at each rejection. Absent on a step stored without it.
   */
  reviewRounds: z.int().min(0).max(3).optional(),
  /**
   * Set on every step of a run no rigor planned (a merge resolution, a pass page): its steps are never planned
   * again and no review is added to it.
   */
  fixedPlan: z.literal(true).optional(),
  /**
   * Set on a build step that writes its own plan before it builds, because its rigor plans in the Build
   * session: the plan it records is the step's result. Absent otherwise.
   */
  plansFirst: z.literal(true).optional(),
  /**
   * Set on a step that runs the playbook's default pick for its cell, a tier at an effort: a retry climbs the
   * default ladder of tiers and efforts, never by score. Absent otherwise.
   */
  ladder: z.literal(true).optional(),
  /**
   * The provider session that last ran this step, so a send-back can resume it. Absent until a session of
   * the step has started.
   */
  providerSessionId: z.string().min(1).optional(),
  /** Set when a reviewer's send-back targets this step; see `FixFresh`. Absent otherwise. */
  fixFresh: z.enum(FixFresh).optional(),
  /**
   * Set on a review or QA step whose rejection used up the retry limit and shipped the work anyway:
   * the follow-up task 10db filed for the findings that stayed open. Absent otherwise.
   */
  shippedAtLimit: ShippedAtLimit.optional(),
  /** Times the acceptance check sent this build step's work back; absent until it has. */
  acceptanceSentBack: z.int().min(0).optional(),
  /**
   * Set on a Plan step whose planner asked for its plan to be reviewed (a `plan_review` proposal): a Plan
   * Review step is added after it when it ends. Absent otherwise.
   */
  planReviewAsked: z.literal(true).optional(),
});
export type WorkstreamStep = z.infer<typeof WorkstreamStep>;

/** What starting a task would run, before it runs (the M2b approval sheet edits this). */
export const StepPlanDto = z.object({
  /** The rigor the steps came from; null for a plan no rigor made, such as a merge fix. */
  rigor: z.enum(Rigor).nullable(),
  steps: z.array(WorkstreamStep),
  /** Steps whose need no profile within the budget ceiling meets; starting is refused while any remain. */
  overBudget: z.array(z.int().min(0)),
});
export type StepPlanDto = z.infer<typeof StepPlanDto>;

/** How a step with no persona is named. */
export const ROLE_LABEL: Readonly<Record<StepRole, string>> = {
  plan: 'Planner',
  plan_review: 'Plan reviewer',
  implement: 'Implementer',
  review: 'Reviewer',
  qa: 'QA',
};

/** A step by name, in Settings' words, wherever a run's steps are listed or added. */
export const STEP_LABEL: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Plan',
  [StepRole.PlanReview]: 'Plan Review',
  [StepRole.Implement]: 'Build',
  [StepRole.Review]: 'Review',
  [StepRole.Qa]: 'QA',
};

/** A task's plan as the builder reads it, and who wrote it. */
export interface TaskPlan {
  readonly personaName: string;
  readonly summary: string;
  /** When the plan was recorded. */
  readonly at: string;
}

/** What of a step says whether it recorded the run's plan, and what the plan is. */
type PlanningStep = Pick<WorkstreamStep, 'role' | 'personaName' | 'plansFirst'> & {
  readonly result: Pick<StepResult, 'summary' | 'at'> | null;
};

/** The latest plan a run recorded: a Plan step's result, or the one a build step that plans first wrote. */
export function planOf(steps: readonly PlanningStep[]): TaskPlan | null {
  const step = steps.findLast(
    (s) =>
      s.result !== null &&
      (s.role === StepRole.Plan || (s.role === StepRole.Implement && s.plansFirst === true)),
  );
  if (!step?.result) return null;
  return {
    personaName: step.personaName,
    summary: step.result.summary,
    at: step.result.at,
  };
}

/** The build's account of its work, and the step that wrote it. */
export interface TaskReport {
  readonly personaName: string;
  readonly summary: string;
  /** When the build session ended. */
  readonly at: string;
}

/** The latest report an implement step kept; null when no build session has ended with one. */
export function reportOf(steps: readonly WorkstreamStep[]): TaskReport | null {
  const step = steps.findLast((s) => s.role === StepRole.Implement && s.report !== undefined);
  if (!step?.report) return null;
  return {
    personaName: step.personaName || ROLE_LABEL.implement,
    summary: step.report.summary,
    at: step.report.at,
  };
}

/** What of a step says which report is the latest, whose it is and whether it still stands. */
type ReportingStep = Pick<
  WorkstreamStep,
  'role' | 'personaName' | 'attempts' | 'startedAt' | 'report'
>;

/**
 * The report of the latest implement step before `stepIndex`, for the step there to read; null when none
 * has one. A send-back that reran the build and got no report leaves the older one, marked not current.
 */
export function implementationReportFor(
  steps: readonly ReportingStep[],
  stepIndex: number,
): ImplementationReport | null {
  const step = steps
    .slice(0, stepIndex)
    .findLast((s) => s.role === StepRole.Implement && s.report !== undefined);
  if (!step?.report) return null;
  const { summary, sessionId, at, attempt } = step.report;
  return {
    personaName: step.personaName || ROLE_LABEL.implement,
    summary,
    sessionId,
    at,
    attempt: attempt ?? null,
    // The step's attempt now, and its latest start, both say whether a later run wrote nothing.
    current:
      (attempt === undefined || attempt === step.attempts + 1) &&
      (step.startedAt === null || at >= step.startedAt),
  };
}

/** A stored plan has no step at the index; falling back would hand a read-only step edit access. */
export class StepIndexError extends Error {
  override readonly name = 'StepIndexError';
  constructor(stepIndex: number, planLength: number) {
    super(`No step at index ${String(stepIndex)} in a plan of ${String(planLength)} steps`);
  }
}

export interface StepPosition {
  readonly steps: readonly WorkstreamStep[];
  readonly stepIndex: number;
  readonly model: string;
  readonly effort: Effort;
}

/** The step a workstream is on. One started before flows has none stored: it runs as one implement step. */
export function currentStep(ws: StepPosition): WorkstreamStep {
  if (ws.steps.length > 0) {
    const stored = ws.steps[ws.stepIndex];
    if (stored) return stored;
    throw new StepIndexError(ws.stepIndex, ws.steps.length);
  }
  return {
    role: StepRole.Implement,
    personaId: null,
    personaName: ROLE_LABEL.implement,
    tools: ToolAccess.Edit,
    profileId: null,
    model: ws.model,
    effort: ws.effort,
    need: 0,
    setting: null,
    reason: 'started before flows: runs on its stored model',
    overBudget: false,
    pinned: true,
    status: StepStatus.Running,
    attempts: 0,
    startedAt: null,
    sessionFloor: 0,
    result: null,
    earlier: [],
    sentBack: 0,
    chosenByBuilder: false,
  };
}
