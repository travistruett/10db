import { z } from 'zod';
import { AccountId, JudgeCallId, TaskId, TrustPrecedentId, WorkstreamId } from './ids';

/** How long an attended decision waits for a model before today's rule applies: a person is waiting. */
export const JUDGE_TIMEOUT_MS = 4_000;

/** Who waits on a judge call: a person in the session, or nobody, as in a lane's run. */
export const JudgeBudget = { Attended: 'attended', Unattended: 'unattended' } as const;
export type JudgeBudget = (typeof JudgeBudget)[keyof typeof JudgeBudget];

/** How long one try of an unattended call waits: long enough for a slow answer or a large prompt. */
export const JUDGE_UNATTENDED_TIMEOUT_MS = 12_000;
/** The tries an unattended call makes before today's rule applies; only a timeout is tried again. */
export const JUDGE_UNATTENDED_ATTEMPTS = 2;

/** A routine decision the daemon can ask a fast model to make. */
export const JudgeDecision = {
  /**
   * Retired: a rigor decides up front whether a review runs, so this is never asked. Its logged calls still
   * parse and show, and a stored config that holds it reads with the key dropped.
   */
  ReviewSize: 'review_size',
  /**
   * Retired: nothing asks it, since a session proposes as things are decided. Its logged calls still parse
   * and show, and a stored config that holds it reads with the key dropped.
   */
  ShapeReady: 'shape_ready',
  /** Shape: does this message state a decision or principle worth recording? */
  ShapeRecord: 'shape_record',
  /** Shape: is this a question only someone else can answer? */
  ShapeElsewhere: 'shape_elsewhere',
  /** Stakeholder questions: which of the project's category and topic routes a question belongs to. */
  QuestionRoute: 'question_route',
  /** Stakeholder questions: which option a conversation landed on. */
  ThreadAnswer: 'thread_answer',
  /** Stakeholder questions: which open question a top-level reply answers. */
  ReplyMatch: 'reply_match',
  /** Stakeholder questions: whether a reply approves the open proposal. */
  ApprovalRead: 'approval_read',
  /** Stakeholder questions: whether a reply answers, asks 10db, asks the builder, or is chatter. */
  ReplyKind: 'reply_kind',
  /** Shape's Convert: should these small tasks of one goal be one task? */
  TaskMerge: 'task_merge',
  /** Auto-start: should the next two Ready tasks ship in one pull request? */
  ShipTogether: 'ship_together',
  /** Sizing: how much process a task needs, one of the four rigors. */
  TaskRigor: 'task_rigor',
  /** Sizing: which kinds of work a task touches: a yes/no question per kind in one call, or a choice per kind. */
  TaskKinds: 'task_kinds',
  /** Sizing: whether a task needs pictures: none, a before and an after, or those and a recording. */
  TaskPictures: 'task_pictures',
  /** Sizing: which of the project's areas a new task works in, when the builder named none. */
  TaskArea: 'task_area',
  /** Trust: does a tool call cross one of the four limits, where Claude Code's auto mode doesn't judge it? */
  CrossesLimit: 'crosses_limit',
  /** Trust: the same questions, asked of a stronger model, for a call the limits judge left between yes and no. */
  CrossesLimitSecond: 'crosses_limit_second',
  /** Delivery: does a test a step added earn its place, or duplicate or fold into one that exists? */
  TestValue: 'test_value',
  /**
   * Delivery: is each blocking finding of a Review or QA rejection a fix the session makes now, or a follow-up
   * task? One yes/no question per finding.
   */
  FindingSort: 'finding_sort',
  /** Delivery: after a step's check fails with tries left, retry, step up a model, or ask the builder? */
  StepFailure: 'step_failure',
  /** Acceptance: is each acceptance criterion of a finished task met by its change? One yes/no question per criterion. */
  Acceptance: 'acceptance',
  /** Acceptance: the same questions, asked of a stronger model, for a criterion the first call left unclear or not met. */
  AcceptanceSecond: 'acceptance_second',
  /**
   * Acceptance: before any change exists, whether each criterion a rule left open can be judged from a change, is
   * better judged by the builder at a desk, or needs the builder's product call. Marks who checks it and when.
   */
  CriteriaKind: 'criteria_kind',
  /** Watchpoints: does a run's change do what a watchpoint's question asks about, in the files its rules left open? */
  WatchpointQuestion: 'watchpoint_question',
  /**
   * Watchpoints: do the hunks of a hit on a watchpoint set to Ask meet the watchpoint's guidance, and is the change
   * destructive? Read in shadow until the builder lets it act.
   */
  WatchpointRead: 'watchpoint_read',
  /**
   * Ownership: which of the builder's three judgment questions (a move that can't be taken back, a change to what
   * the product does or looks like, a promise in the builder's name) a shipped change raises, in shadow.
   */
  OwnershipTest: 'ownership_test',
  /** Proposals: does a lane's new-task proposal repeat an open task or another lane's pending proposal? */
  ProposalMatch: 'proposal_match',
  /** Capability gaps: does a lane's prerequisite or blocked report ask for what no lane or 10db can do? */
  CapabilityGap: 'capability_gap',
} as const;
export type JudgeDecision = (typeof JudgeDecision)[keyof typeof JudgeDecision];

/** What came of a judge call: the decision's own outcomes, and the fallback that made today's rule apply. */
export const JudgeOutcome = {
  Acted: 'acted',
  BelowFloor: 'below_floor',
  FallbackOff: 'fallback_off',
  FallbackNoKey: 'fallback_no_key',
  FallbackTimeout: 'fallback_timeout',
  FallbackError: 'fallback_error',
  /**
   * The call did not fail, and nothing used it: a cancel or a shutdown cut it short, with no answer,
   * or its answer came back and was never applied.
   */
  Stopped: 'stopped',
  /** A decision in shadow (a Shape decision, a watchpoint's question): the answer was logged to be scored, and nothing acted on it. */
  Shadow: 'shadow',
  /** The builder changed the value the judge set, so the call is counted as wrong. */
  Overridden: 'overridden',
} as const;
export type JudgeOutcome = (typeof JudgeOutcome)[keyof typeof JudgeOutcome];

export const JudgeDecisionConfig = z.object({
  enabled: z.boolean(),
  /** A model the Decisions account offers: an OpenRouter id such as `typesafe/jev-1.13`, or the Anthropic or Bedrock id its list holds. */
  model: z.string().trim().min(1),
  /** The confidence an answer must reach before 10db acts on it. */
  floor: z.number().min(0).max(1),
});
export type JudgeDecisionConfig = z.infer<typeof JudgeDecisionConfig>;

const DEFAULT_DECISION: JudgeDecisionConfig = {
  enabled: true,
  model: 'typesafe/jev-1.13',
  floor: 0.8,
};

/** A wrong area only costs a mid-run `request_claim`, so the area pick acts on a lower confidence. */
const TASK_AREA_DECISION: JudgeDecisionConfig = { ...DEFAULT_DECISION, floor: 0.5 };

/** Later decisions: a config stored before them reads with their defaults. */
const shapeDecision = (): z.ZodDefault<typeof JudgeDecisionConfig> =>
  JudgeDecisionConfig.default({ ...DEFAULT_DECISION });

/**
 * The limits decisions read their floor both ways: a limit at or above it skips the call, and every limit under
 * one minus it runs the call.
 */
const LIMITS_FLOOR = 0.7;

/**
 * The model the second opinion on limits starts on for an OpenRouter account: the one a replay of real lane calls
 * and dangerous controls showed settles them (`decisions/2026-11-24-the-limits-judge-asks-a-question-per-limit.md`).
 * A safety judge's default is a model shown to work, not whatever a tier resolves to on the account.
 */
export const OPENROUTER_SECOND_OPINION_MODEL = 'anthropic/claude-haiku-5.5';

/** The model the acceptance second call starts on for an OpenRouter account. */
export const OPENROUTER_ACCEPTANCE_SECOND_MODEL = 'anthropic/claude-sonnet-5.5';

const SECOND_OPINION_DECISION: JudgeDecisionConfig = {
  enabled: true,
  model: OPENROUTER_SECOND_OPINION_MODEL,
  floor: LIMITS_FLOOR,
};

/** Acceptance ships switched off: the builder turns it on in Settings once a replay has passed. */
const ACCEPTANCE_DECISION: JudgeDecisionConfig = { ...DEFAULT_DECISION, enabled: false };
const ACCEPTANCE_SECOND_DECISION: JudgeDecisionConfig = {
  enabled: false,
  model: OPENROUTER_ACCEPTANCE_SECOND_MODEL,
  floor: 0.7,
};

/** Criteria marks are advice, so the decision ships on, with the acceptance second call's model and floor. */
const CRITERIA_KIND_DECISION: JudgeDecisionConfig = {
  ...ACCEPTANCE_SECOND_DECISION,
  enabled: true,
};

/** A watchpoint's question ships switched off and in shadow: its answer is logged and kept, and acts on nothing. */
const WATCHPOINT_QUESTION_DECISION: JudgeDecisionConfig = { ...DEFAULT_DECISION, enabled: false };

/** A watchpoint read is configured as a watchpoint's question is: switched off, floor 0.8, in shadow. */
const WATCHPOINT_READ_DECISION: JudgeDecisionConfig = { ...DEFAULT_DECISION, enabled: false };

export const JudgeConfig = z.object({
  enabled: z.boolean(),
  /** The OpenRouter, Anthropic API key or Bedrock account decisions run on; null until the builder picks one. */
  accountId: AccountId.nullable().default(null),
  decisions: z.object({
    [JudgeDecision.ShapeRecord]: shapeDecision(),
    [JudgeDecision.ShapeElsewhere]: shapeDecision(),
    [JudgeDecision.QuestionRoute]: shapeDecision(),
    [JudgeDecision.ThreadAnswer]: shapeDecision(),
    [JudgeDecision.ReplyMatch]: shapeDecision(),
    [JudgeDecision.ApprovalRead]: shapeDecision(),
    [JudgeDecision.ReplyKind]: shapeDecision(),
    [JudgeDecision.TaskMerge]: shapeDecision(),
    [JudgeDecision.ShipTogether]: shapeDecision(),
    [JudgeDecision.TaskRigor]: shapeDecision(),
    [JudgeDecision.TaskKinds]: shapeDecision(),
    [JudgeDecision.TaskPictures]: shapeDecision(),
    [JudgeDecision.TaskArea]: JudgeDecisionConfig.default({ ...TASK_AREA_DECISION }),
    [JudgeDecision.CrossesLimit]: shapeDecision(),
    [JudgeDecision.CrossesLimitSecond]: JudgeDecisionConfig.default({ ...SECOND_OPINION_DECISION }),
    [JudgeDecision.TestValue]: shapeDecision(),
    [JudgeDecision.FindingSort]: shapeDecision(),
    [JudgeDecision.StepFailure]: shapeDecision(),
    [JudgeDecision.Acceptance]: JudgeDecisionConfig.default({ ...ACCEPTANCE_DECISION }),
    [JudgeDecision.AcceptanceSecond]: JudgeDecisionConfig.default({
      ...ACCEPTANCE_SECOND_DECISION,
    }),
    [JudgeDecision.CriteriaKind]: JudgeDecisionConfig.default({ ...CRITERIA_KIND_DECISION }),
    [JudgeDecision.WatchpointQuestion]: JudgeDecisionConfig.default({
      ...WATCHPOINT_QUESTION_DECISION,
    }),
    [JudgeDecision.WatchpointRead]: JudgeDecisionConfig.default({
      ...WATCHPOINT_READ_DECISION,
    }),
    [JudgeDecision.OwnershipTest]: shapeDecision(),
    [JudgeDecision.ProposalMatch]: shapeDecision(),
    [JudgeDecision.CapabilityGap]: shapeDecision(),
  }),
});
export type JudgeConfig = z.infer<typeof JudgeConfig>;

/** A decision 10db still asks a model, and so still configures: every one but the retired `review_size` and `shape_ready`. */
export type AskedDecision = keyof JudgeConfig['decisions'];

export const DEFAULT_JUDGE_CONFIG: JudgeConfig = {
  enabled: true,
  accountId: null,
  decisions: {
    [JudgeDecision.ShapeRecord]: { ...DEFAULT_DECISION },
    [JudgeDecision.ShapeElsewhere]: { ...DEFAULT_DECISION },
    [JudgeDecision.QuestionRoute]: { ...DEFAULT_DECISION },
    [JudgeDecision.ThreadAnswer]: { ...DEFAULT_DECISION },
    [JudgeDecision.ReplyMatch]: { ...DEFAULT_DECISION },
    [JudgeDecision.ApprovalRead]: { ...DEFAULT_DECISION },
    [JudgeDecision.ReplyKind]: { ...DEFAULT_DECISION },
    [JudgeDecision.TaskMerge]: { ...DEFAULT_DECISION },
    [JudgeDecision.ShipTogether]: { ...DEFAULT_DECISION },
    [JudgeDecision.TaskRigor]: { ...DEFAULT_DECISION },
    [JudgeDecision.TaskKinds]: { ...DEFAULT_DECISION },
    [JudgeDecision.TaskPictures]: { ...DEFAULT_DECISION },
    [JudgeDecision.TaskArea]: { ...TASK_AREA_DECISION },
    [JudgeDecision.CrossesLimit]: { ...DEFAULT_DECISION, floor: LIMITS_FLOOR },
    [JudgeDecision.CrossesLimitSecond]: { ...SECOND_OPINION_DECISION },
    [JudgeDecision.TestValue]: { ...DEFAULT_DECISION },
    [JudgeDecision.FindingSort]: { ...DEFAULT_DECISION },
    [JudgeDecision.StepFailure]: { ...DEFAULT_DECISION },
    [JudgeDecision.Acceptance]: { ...ACCEPTANCE_DECISION },
    [JudgeDecision.AcceptanceSecond]: { ...ACCEPTANCE_SECOND_DECISION },
    [JudgeDecision.CriteriaKind]: { ...CRITERIA_KIND_DECISION },
    [JudgeDecision.WatchpointQuestion]: { ...WATCHPOINT_QUESTION_DECISION },
    [JudgeDecision.WatchpointRead]: { ...WATCHPOINT_READ_DECISION },
    [JudgeDecision.OwnershipTest]: { ...DEFAULT_DECISION },
    [JudgeDecision.ProposalMatch]: { ...DEFAULT_DECISION },
    [JudgeDecision.CapabilityGap]: { ...DEFAULT_DECISION },
  },
};

/** Whether 10db still asks this decision, so it has a config; a retired one only labels logged calls. */
export function isAskedDecision(decision: JudgeDecision): decision is AskedDecision {
  return decision in DEFAULT_JUDGE_CONFIG.decisions;
}

/**
 * What the Decisions account's provider says is left to spend. An OpenRouter account is read on a slow
 * schedule; an Anthropic API key or Bedrock reports no balance, which is said instead of guessed.
 */
export const AccountBalanceDto = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('reported'),
    remainingUsd: z.number(),
    /** When the provider was asked. */
    readAt: z.iso.datetime(),
    /** `credits`: the account's purchased credits less its usage; `key_limit`: what is left of the key's own spend limit. */
    source: z.enum(['credits', 'key_limit']),
  }),
  z.object({
    state: z.literal('unreported'),
    /** Why there is no figure, and what 10db relies on instead. */
    reason: z.string(),
  }),
  z.object({
    state: z.literal('unread'),
    /** Why the last read failed; null before the first read. */
    problem: z.string().nullable(),
  }),
]);
export type AccountBalanceDto = z.infer<typeof AccountBalanceDto>;

export const JudgeStatusDto = z.object({
  config: JudgeConfig,
  /** The account decisions run on, or null when none is picked or the one picked no longer resolves. */
  account: z
    .object({
      id: AccountId,
      label: z.string(),
      /** Whether the key is usable: `secretState` is `set`. */
      secretSet: z.boolean(),
      /** Whether the account's key is recorded, missing from the Keychain, or changed since it was recorded. */
      secretState: z.enum(['set', 'missing', 'changed']),
      /** Why the account's latest decision fell back to rules (a rejected key, an expired profile); absent when it answered. */
      fallback: z.string().nullable().optional(),
      /** The AWS profile a Bedrock account signs with; it keeps no key. Absent for any other account. */
      awsProfile: z.string().nullable().optional(),
      /** What the account's provider reports as left to spend; absent from a daemon with the judge off. */
      balance: AccountBalanceDto.optional(),
    })
    .nullable(),
  /** The daemon was started with `TENDB_JUDGE=off`: it never reads the key or calls OpenRouter. */
  off: z.boolean(),
});
export type JudgeStatusDto = z.infer<typeof JudgeStatusDto>;

const JudgeDecisionConfigPatch = JudgeDecisionConfig.partial().strict();

/** `PATCH /judge`: any subset of the config. */
export const JudgeConfigPatch = z
  .object({
    enabled: z.boolean(),
    accountId: AccountId.nullable(),
    decisions: z
      .object({
        [JudgeDecision.ShapeRecord]: JudgeDecisionConfigPatch,
        [JudgeDecision.ShapeElsewhere]: JudgeDecisionConfigPatch,
        [JudgeDecision.QuestionRoute]: JudgeDecisionConfigPatch,
        [JudgeDecision.ThreadAnswer]: JudgeDecisionConfigPatch,
        [JudgeDecision.ReplyMatch]: JudgeDecisionConfigPatch,
        [JudgeDecision.ApprovalRead]: JudgeDecisionConfigPatch,
        [JudgeDecision.ReplyKind]: JudgeDecisionConfigPatch,
        [JudgeDecision.TaskMerge]: JudgeDecisionConfigPatch,
        [JudgeDecision.ShipTogether]: JudgeDecisionConfigPatch,
        [JudgeDecision.TaskRigor]: JudgeDecisionConfigPatch,
        [JudgeDecision.TaskKinds]: JudgeDecisionConfigPatch,
        [JudgeDecision.TaskPictures]: JudgeDecisionConfigPatch,
        [JudgeDecision.TaskArea]: JudgeDecisionConfigPatch,
        [JudgeDecision.CrossesLimit]: JudgeDecisionConfigPatch,
        [JudgeDecision.CrossesLimitSecond]: JudgeDecisionConfigPatch,
        [JudgeDecision.TestValue]: JudgeDecisionConfigPatch,
        [JudgeDecision.FindingSort]: JudgeDecisionConfigPatch,
        [JudgeDecision.StepFailure]: JudgeDecisionConfigPatch,
        [JudgeDecision.Acceptance]: JudgeDecisionConfigPatch,
        [JudgeDecision.AcceptanceSecond]: JudgeDecisionConfigPatch,
        [JudgeDecision.CriteriaKind]: JudgeDecisionConfigPatch,
        [JudgeDecision.WatchpointQuestion]: JudgeDecisionConfigPatch,
        [JudgeDecision.WatchpointRead]: JudgeDecisionConfigPatch,
        [JudgeDecision.OwnershipTest]: JudgeDecisionConfigPatch,
        [JudgeDecision.ProposalMatch]: JudgeDecisionConfigPatch,
        [JudgeDecision.CapabilityGap]: JudgeDecisionConfigPatch,
      })
      .partial()
      .strict(),
  })
  .partial()
  .strict();
export type JudgeConfigPatch = z.infer<typeof JudgeConfigPatch>;

export const JudgeTestResultDto = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    model: z.string(),
    latencyMs: z.number(),
    costUsd: z.number().nullable(),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type JudgeTestResultDto = z.infer<typeof JudgeTestResultDto>;

export const JudgeCallDto = z.object({
  id: JudgeCallId,
  decision: z.enum(JudgeDecision),
  model: z.string(),
  /** The question sent, not the state: the state is task text and a diff. */
  question: z.string(),
  answer: z.string().nullable(),
  confidence: z.number().nullable(),
  /** Each question's probability of yes, for a decision that asks several yes/no questions; null for a choice. */
  probabilities: z.record(z.string(), z.number()).nullable(),
  outcome: z.enum(JudgeOutcome),
  /** The whole wait, over every try. */
  latencyMs: z.number().nullable(),
  /** How many tries the call took: an unattended call that timed out once is tried again. */
  attempts: z.int().min(1),
  costUsd: z.number().nullable(),
  workstreamId: WorkstreamId.nullable(),
  taskId: TaskId.nullable(),
  /** The precedent that allowed the call; null unless the reading was by precedent. */
  precedentId: TrustPrecedentId.nullable(),
  /** The program the shell call runs, as `trust/program-key.ts` names it; null for a call with no key. */
  programKey: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type JudgeCallDto = z.infer<typeof JudgeCallDto>;

/** `GET /judge/calls/page`: 1 to 100 calls (a larger number is read as 100, a non-number as 20), newest first. */
export const JudgeCallsPageQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .catch(20)
    .transform((n) => Math.min(n, 100)),
  offset: z.coerce.number().int().min(0).default(0),
  decision: z.enum(JudgeDecision).optional(),
  outcome: z.enum(JudgeOutcome).optional(),
});
export type JudgeCallsPageQuery = z.infer<typeof JudgeCallsPageQuery>;

export const JudgeCallsPageDto = z.object({
  calls: z.array(JudgeCallDto),
  /** Every call the filters match, not just this page. */
  total: z.int().min(0),
});
export type JudgeCallsPageDto = z.infer<typeof JudgeCallsPageDto>;
