import { z } from 'zod';
import { BuilderCall, MAX_BUILDER_CALLS } from './card-decider';
import { refuseProcessOnly } from './criterion-class';
import { InboxOption, QUESTION_TOPIC_MAX, Title } from './entities';
import { WatchpointNotes } from './watchpoint-hit';
import { WatchpointProposal } from './watchpoints';
import { BriefKey } from './goals';
import { HandoffDto, HandoffInput } from './handoff';
import {
  ClaimId,
  DecisionId,
  DeviationId,
  EvidenceId,
  HandoffId,
  InboxItemId,
  PrincipleId,
  ProposalId,
  TaskId,
  WorkstreamId,
} from './ids';
import { HyphenatedKey } from './keys';
import { PageStory, StoryAnswer } from './page-story';
import { PrincipleDraft } from './knowledge';
import { KnowledgeTags, NO_TAGS, PartPath } from './knowledge-tags';
import {
  AnchorCheckDto,
  PlanAlternative,
  PlanAnchor,
  ApprovedMockup,
  PlanContext,
  PlanEntryKind,
  PlanEntryState,
} from './plan-record';
import {
  ClaimKind,
  KnowledgeScope,
  PrincipleKind,
  ProposalKind,
  QUESTION_CATEGORY_HINTS,
  QuestionCategory,
  Severity,
  TaskStatus,
  Urgency,
  Verdict,
} from './states';
import { Rigor, RiskKindKey } from './rigor';
import { ImplementationReport, MAX_STEP_FINDINGS, MAX_STEP_SUMMARY, StepFinding } from './steps';

const OpId = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{8,100}$/)
  .describe('A unique ID for this call. Reuse it only when retrying the same call.');

/**
 * How many routes a page's turn, or an ordinary task's run, may name for its pictures with
 * `report_pages` (Workbench spec §10).
 */
export const REPORTED_ROUTES_MAX = 4;

/** The lane's read-only tools over its task's Plan: they answer only from that Plan. */
export const PlanToolName = {
  GetPlanSection: 'get_plan_section',
  GetPlanEntry: 'get_plan_entry',
  FindPlanEntries: 'find_plan_entries',
} as const;
export type PlanToolName = (typeof PlanToolName)[keyof typeof PlanToolName];

export const McpToolName = {
  ...PlanToolName,
  GetContext: 'get_context',
  FindKnowledge: 'find_knowledge',
  AskHuman: 'ask_human',
  RecordDecision: 'record_decision',
  Propose: 'propose',
  ReportDeviation: 'report_deviation',
  FileFollowUp: 'file_follow_up',
  RequestClaim: 'request_claim',
  InstallDependencies: 'install_dependencies',
  MergeBase: 'merge_base',
  Commit: 'commit',
  RestoreCommitted: 'restore_committed',
  RecordEvidence: 'record_evidence',
  WriteHandoff: 'write_handoff',
  CompleteStep: 'complete_step',
  ReportPages: 'report_pages',
  ReportBlocked: 'report_blocked',
  ResizeTask: 'resize_task',
  WaitOnPrerequisite: 'wait_on_prerequisite',
  KeepContext: 'keep_context',
} as const;
export type McpToolName = (typeof McpToolName)[keyof typeof McpToolName];

/** What `merge_base` came to. */
export const MergeBaseResult = {
  /** The copy now holds the base's newer commits. */
  Merged: 'merged',
  /** The copy already held the base as it is now. */
  UpToDate: 'up_to_date',
  /** The base is merged, with git's conflict markers left for the lane to resolve. */
  Conflicted: 'conflicted',
  /** The base's newer commits are not in the copy. */
  NotMerged: 'not_merged',
} as const;
export type MergeBaseResult = (typeof MergeBaseResult)[keyof typeof MergeBaseResult];

export const KnowledgeHit = z.object({
  kind: z.literal('decision'),
  id: DecisionId,
  question: z.string(),
  choice: z.string(),
  rationale: z.string(),
  scope: z.enum(KnowledgeScope),
  area: z.string().nullable(),
  tags: KnowledgeTags.default(NO_TAGS),
});
export type KnowledgeHit = z.infer<typeof KnowledgeHit>;

export const PrincipleHit = z.object({
  kind: z.literal('principle'),
  id: PrincipleId,
  statement: z.string(),
  principleKind: z.enum(PrincipleKind),
  topicKey: z.string(),
  scope: z.enum(KnowledgeScope),
  area: z.string().nullable(),
  tags: KnowledgeTags.default(NO_TAGS),
});
export type PrincipleHit = z.infer<typeof PrincipleHit>;

/** Which shelf `find_knowledge` searches. */
export const KnowledgeKindFilter = {
  Any: 'any',
  Decision: 'decision',
  Principle: 'principle',
} as const;
export type KnowledgeKindFilter = (typeof KnowledgeKindFilter)[keyof typeof KnowledgeKindFilter];

/** A task the pack's task directly depends on, by name and record only. */
export const PackPrerequisite = z.object({
  id: TaskId,
  title: z.string(),
  status: z.enum(TaskStatus),
  /** Its latest run is in this run's batch. */
  sameBatch: z.boolean(),
});
export type PackPrerequisite = z.infer<typeof PackPrerequisite>;

export const ContextPack = z.object({
  task: z.object({
    title: z.string(),
    description: z.string(),
    acceptanceCriteria: z.array(z.string()),
  }),
  claims: z.array(z.object({ kind: z.enum(ClaimKind), name: z.string() })),
  handoff: HandoffDto.nullable(),
  pendingAnswer: z
    .object({
      question: z.string(),
      answer: z.string(),
      note: z.string().nullable(),
      /** Who gave the answer: a handle, or null when the builder did. */
      answeredBy: z.string().nullable().default(null),
      via: z.enum(['inbox', 'slack']).default('inbox'),
      /** The answerer's own words, when they chose none of the options. */
      words: z.string().nullable().default(null),
      conversation: z.array(z.object({ name: z.string(), text: z.string() })).default([]),
    })
    .nullable(),
  knowledge: z.object({
    policies: z.array(PrincipleHit),
    heuristics: z.array(PrincipleHit),
    decisions: z.array(KnowledgeHit),
    /** The budget in estimated tokens, and how much of it the shelves used (spec §9 `budget_used`). */
    budget: z.int(),
    budgetUsed: z.int(),
    /** What each shelf left out for want of room (spec §9 `dropped_count`, per shelf). */
    dropped: z.object({ policies: z.int(), heuristics: z.int(), decisions: z.int() }),
    droppedCount: z.int(),
    /** What did not fit, by name: every policy, and the decisions closest to the task. */
    leftOut: z
      .object({
        policies: z.array(z.object({ id: PrincipleId, topicKey: z.string() })),
        decisions: z.array(z.object({ id: DecisionId, question: z.string() })),
      })
      .default({ policies: [], decisions: [] }),
    empty: z.boolean(),
  }),
  /** The task's Plan section and what it cites, for a task made from a Plan; null for the others. */
  plan: PlanContext.nullable().default(null),
  /** The mock-ups the builder approved for the task, which its lane builds to; none for most tasks. */
  mockups: z.array(ApprovedMockup).default([]),
  /** What the build wrote when its session ended, for a step after it; null for the build itself and when none. */
  implementationReport: ImplementationReport.nullable().default(null),
  /**
   * The tasks this one directly depends on, as recorded when the pack was built; `omitted` counts
   * those not listed. Null when it depends on none.
   */
  prerequisites: z
    .object({ tasks: z.array(PackPrerequisite), omitted: z.int() })
    .nullable()
    .default(null),
});
export type ContextPack = z.infer<typeof ContextPack>;

/** Most follow-up tasks one step result may file. */
export const MAX_FOLLOW_UPS = 10;

/** The longest reason a QA step may give for reporting no page story. */
const NO_PAGE_STORY_MAX = 300;

/** A task a review step asks 10db to file: the rest (project, landing, areas, Icebox) comes from the task it reviews. */
export const FollowUpInput = z.object({
  title: Title.describe('The outcome, as what is true when it is done.'),
  description: z.string().min(1).describe('What you saw, where, and why it matters.'),
  acceptanceCriteria: refuseProcessOnly(z.array(z.string().min(1))).default([]),
});
export type FollowUpInput = z.infer<typeof FollowUpInput>;

/**
 * The harm that earns a problem a task filed with no person asked. Anything a lane can name none of these for
 * stays a line in its report.
 */
export const FollowUpHarm = {
  Broken: 'broken',
  LostWork: 'lost_work',
  Security: 'security',
  Overspend: 'overspend',
  None: 'none',
} as const;
export type FollowUpHarm = (typeof FollowUpHarm)[keyof typeof FollowUpHarm];

/** What each harm means, as a lane reads it when it chooses one. */
export const FOLLOW_UP_HARM_RULE =
  "`broken`: something a person using the product would notice is broken today: it fails, shows something wrong, or doesn't do what it says. `lost_work`: work or data is lost, overwritten or corrupted. `security`: someone or something can read, run or reach what it should not. `overspend`: money or usage goes past a limit that was set. `none`: anything else, including doc or comment wording, a missing test, proving or measuring something, a refactor or cleanup, a feature or setting that doesn't exist yet, a remaining section of a plan or design, and a race or edge case nobody has seen happen.";

/** What a lane says shows the harm: the least that lets the builder judge the task without asking. */
const HarmEvidence = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .describe(
    'What goes wrong today, for whom, and how you know: what you saw, or the exact steps that make it happen.',
  );

/** The builder's own words asking for a task: it is then theirs, so it needs no harm and is never retired. */
const BuilderAsked = z
  .string()
  .trim()
  .min(6)
  .max(500)
  .describe(
    'Only when the builder asked you, in a message or an answer on this task, to file this: their words asking for it, quoted exactly. 10db checks them, then files it whatever the harm. Leave it out for anything you decided to file yourself.',
  );

/** A problem a lane found that is not its task's to fix: the rest comes from the task it is working on. */
export const FileFollowUpInput = z.object({
  title: Title.describe('The outcome, as what is true once the problem is fixed.'),
  harm: z
    .enum(FollowUpHarm)
    .default(FollowUpHarm.None)
    .describe(`Always say which. ${FOLLOW_UP_HARM_RULE} 10db files nothing for \`none\`.`),
  evidence: HarmEvidence.optional(),
  builderAsked: BuilderAsked.optional(),
  description: z
    .string()
    .min(1)
    .describe('What has to change, and where the next session should start.'),
  acceptanceCriteria: refuseProcessOnly(z.array(z.string().min(1)))
    .default([])
    .describe('What must be true for the problem to count as fixed.'),
});
export type FileFollowUpInput = z.infer<typeof FileFollowUpInput>;

/** What `find_plan_entries` may search. */
export const PlanSearchKind = {
  ...PlanEntryKind,
  Decision: 'decision',
  Question: 'question',
  Finding: 'finding',
  Section: 'section',
} as const;
export type PlanSearchKind = (typeof PlanSearchKind)[keyof typeof PlanSearchKind];

/** A record entry of the task's Plan, at its current version, with this lane's checks of its anchors. */
const PlanEntryOutput = z.object({
  kind: z.enum(PlanEntryKind),
  key: z.string(),
  title: z.string(),
  version: z.int().min(1),
  body: z.json(),
  anchors: z.array(PlanAnchor),
  checks: z.array(AnchorCheckDto),
  sources: z.array(z.string()),
  verified: z.boolean(),
  checkedAt: z.string().nullable(),
  state: z.enum(PlanEntryState),
});

export const McpToolInputs = {
  get_plan_section: z.object({
    ref: z.string().min(1).describe('doc#slug, as your brief names it; a task section is task-N'),
    revision: z.int().min(1).optional(),
  }),
  get_plan_entry: z.object({ key: BriefKey }),
  find_plan_entries: z.object({
    query: z.string().min(1),
    kinds: z.array(z.enum(PlanSearchKind)).optional(),
    limit: z.int().min(1).max(50).default(20),
  }),
  get_context: z.object({}),
  find_knowledge: z.object({
    query: z.string().min(1),
    limit: z
      .int()
      .min(1)
      .max(20)
      .default(5)
      .describe('The most results per shelf: up to this many decisions and this many principles.'),
    kind: z
      .enum(KnowledgeKindFilter)
      .default(KnowledgeKindFilter.Any)
      .describe('Search only decisions, only principles, or both.'),
    about: PartPath.optional().describe(
      'A folder or file of the repository, such as apps/desktop: only the records about it, a folder that holds it or something in it.',
    ),
  }),
  ask_human: z.object({
    opId: OpId,
    category: z.enum(QuestionCategory).describe(
      Object.values(QuestionCategory)
        .map(
          (c) => `${c}: ${QUESTION_CATEGORY_HINTS[c].hint} (${QUESTION_CATEGORY_HINTS[c].covers})`,
        )
        .join('; '),
    ),
    question: z.string().min(1).max(2000),
    options: z.array(InboxOption).min(2).max(4),
    topic: z
      .string()
      .min(1)
      .max(QUESTION_TOPIC_MAX)
      .describe(
        "A short label for what the question is about, at most 40 characters: one of the project's topics from your briefing when it is about one. The card's title starts with it",
      ),
    recommendation: z.string().optional(),
    urgency: z.enum(Urgency).default(Urgency.Normal),
    consequences: z.string().optional(),
    affectedScope: z.string().optional(),
    assume: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe(
        'In a task nobody is watching: the label of the option you go ahead with, since nothing waits for an answer. Required unless oneWayDoor or the category is access',
      ),
    undo: z
      .string()
      .max(500)
      .optional()
      .describe(
        'In a task nobody is watching: how the work would be undone if the answer is another option. Required with assume',
      ),
    oneWayDoor: z
      .boolean()
      .default(false)
      .describe(
        "True when the choice can't be undone or needs access this lane doesn't have: the lane goes ahead with nothing, finishes what doesn't depend on it, commits and calls report_blocked",
      ),
    prerequisite: z
      .object({
        option: z.string().min(1).describe('The label of the option that files the task'),
        title: Title,
        description: z.string().min(1).max(4000),
      })
      .optional()
      .describe(
        'In a task nobody is watching: the task one of your options creates, as a prerequisite of yours. Choosing that option files it and makes your task depend on it. To need a prerequisite without asking, call propose with prerequisite: true instead',
      ),
  }),
  record_decision: z.object({
    opId: OpId,
    question: z.string().min(1),
    choice: z.string().min(1),
    rationale: z.string().min(1),
    scope: z.enum(['project', 'area']),
    area: z.string().optional(),
    parts: z
      .array(PartPath)
      .max(10)
      .optional()
      .describe(
        'The folders or files of the repository the decision is about, such as apps/desktop/src/shell, for a decision with scope project. Leave out one that holds for the whole project.',
      ),
  }),
  propose: z.object({
    opId: OpId,
    kind: z.enum(ProposalKind),
    title: z.string().min(1),
    body: z.string().min(1),
    /**
     * The keys of the kinds the proposed work has (security, auth, migration, dependency, ui, docs, or one
     * the builder made). A small new-task proposal whose kinds need no card is filed to the Icebox without
     * one when it names a `harm`; a kind that asks for a card raises it, except on a prerequisite, whose kinds set the filed
     * task's rigor and review instead. A key no kind has is ignored.
     */
    kinds: z.array(HyphenatedKey).optional(),
    /**
     * The name `kinds` had when a risk tag was a fixed list. Lanes still holding the older tool text send
     * it; each tag is the key of the kind seeded in its place, so it is read as `kinds`. Removed once a
     * release has gone out with the tool text that says `kinds`.
     */
    riskTags: z.array(z.enum(RiskKindKey)).optional(),
    /** Set when the work must join a batch that is already running; a person decides that. */
    joinsRunningBatch: z.boolean().optional(),
    needsFiles: z
      .boolean()
      .optional()
      .describe(
        'For a new task: true when what you need is files only the builder has (a spec, an export, screenshots) rather than new work. Say in the body which files. The card then offers Attach Files, and what the builder attaches is placed read-only in .10db/attachments/ in your copy when the next session on your task starts, listed in its brief, with no permission card. Carry on with what you can meanwhile, and say in your handoff which files you asked for.',
      ),
    needsBuilder: z
      .boolean()
      .optional()
      .describe(
        "For a new task: true when what is missing is the builder's to make (a plan, a spec, a product decision), so no task could make it. 10db files nothing, whatever prerequisite says, and asks the builder on one card; the run holds on that card when your turn ends. Say in the body what is missing.",
      ),
    prerequisite: z
      .boolean()
      .optional()
      .describe(
        "For a new task: true when your task can't meet its acceptance criteria without this work and it adds nothing your task's goal didn't ask for. 10db files it once with no card, whatever its size or kinds, or answers with the open task it repeats. Then call wait_on_prerequisite with the taskId of the answer, so your run waits for it instead of handing off in a loop.",
      ),
    harm: z
      .enum(FollowUpHarm)
      .optional()
      .describe(
        `For a new task that is no prerequisite: the harm it ends. ${FOLLOW_UP_HARM_RULE} 10db files a small proposal by itself only for a harm; with \`none\`, or without this field, it files nothing and raises no card.`,
      ),
    builderAsked: BuilderAsked.optional(),
    costs: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe(
        'What the work costs: its size, the time it adds and any risk. The builder reads it when the proposal reaches them.',
      ),
    principle: PrincipleDraft.optional().describe(
      'For kind "principle": the rule itself. Without it, the body is used as the statement.',
    ),
    watchpoint: WatchpointProposal.optional().describe(
      'For kind "watchpoint": the watchpoint to add, or to replace by its key, in this project (scope "project", where an entry may also be { key, off: true }) or for every project (scope "you"). The body says why.',
    ),
  }),
  report_deviation: z.object({
    opId: OpId,
    cause: z.string().min(1),
    severity: z.enum(Severity),
    reason: z.string().min(1),
    leaveUncommitted: z
      .array(z.string().min(1))
      .max(200)
      .default([])
      .describe(
        "Uncommitted paths 10db asked you to commit that are not this task's work, such as another writer's edits in a shared checkout. 10db leaves them uncommitted and stops sending your step back for them. Never name a file this task changed.",
      ),
  }),
  file_follow_up: FileFollowUpInput.extend({ opId: OpId }),
  request_claim: z.object({
    opId: OpId,
    kind: z.enum(ClaimKind),
    name: z.string().min(1),
    reason: z.string().min(1),
  }),
  install_dependencies: z.object({ opId: OpId }),
  merge_base: z.object({ opId: OpId }),
  commit: z.object({
    opId: OpId,
    paths: z.array(z.string().min(1)).min(1).max(200),
    message: z.string().min(1).max(2000),
    watchpointNotes: WatchpointNotes.optional().describe(
      'One entry per file you changed that your brief says a watchpoint covers: { path, note } with your reason for the change, at most 400 characters. The builder reads it beside the changed lines.',
    ),
  }),
  restore_committed: z.object({
    opId: OpId,
    paths: z
      .array(z.string().min(1))
      .min(1)
      .max(200)
      .describe(
        'Repo-relative files in a hazard you changed and want back as they were last committed. Name each file, not a folder.',
      ),
  }),
  record_evidence: z.object({
    opId: OpId,
    command: z.string().min(1),
    exitCode: z.int(),
    summary: z.string().min(1),
  }),
  write_handoff: HandoffInput.extend({ opId: OpId }),
  keep_context: z.object({
    reason: z
      .string()
      .min(1)
      .max(500)
      .describe('Why the context you hold is worth more than a fresh session’s; 10db stores it.'),
    opId: OpId,
  }),
  report_blocked: z.object({ reason: z.string().min(1).max(2000) }),
  complete_step: z.object({
    opId: OpId,
    summary: z
      .string()
      .min(1)
      .max(MAX_STEP_SUMMARY)
      .describe(
        `Your plan, or your findings as numbered notes: at most ${String(MAX_STEP_SUMMARY)} characters (about 1,000 words), or the call is refused. Name files and steps; don't quote code or restate the task.`,
      ),
    verdict: z
      .enum(Verdict)
      .nullable()
      .default(null)
      .describe('Required for plan_review, review and QA steps; null for a plan step.'),
    noPageStory: z
      .string()
      .trim()
      .min(1)
      .max(NO_PAGE_STORY_MAX)
      .optional()
      .describe(
        'QA steps only: why no story can show a change that does show on a page. 10db says the replay was waived.',
      ),
    nothingChanged: z
      .string()
      .trim()
      .min(1)
      .max(NO_PAGE_STORY_MAX)
      .optional()
      .describe(
        'QA steps only, instead of noPageStory: why nothing on screen differs, such as a moved file or a refactor. 10db then posts no picture of the task.',
      ),
    watchpointNotes: WatchpointNotes.optional().describe(
      'Review and QA steps only: one entry per watchpoint file you checked, { path, note } with the note starting ✓ when it holds up or ⚠ when it does not, and why, at most 400 characters. Leave it out of a plan or plan review.',
    ),
    findings: z
      .array(StepFinding)
      .max(MAX_STEP_FINDINGS)
      .default([])
      .describe(
        "Review, plan review and QA steps only: every finding, sorted. Round 1: every blocker with blocking: true, and anything real that does not block with blocking: false. Round 2 on: a blocker names `earlier` (the number, counted over your earlier blocking findings, of the one it re-raises), sets fromFix: true when the fix's own changes caused it, or sets newRisk (security or data_loss) for a new problem of that kind; anything else you see is blocking: false. Reject if and only if at least one finding is blocking.",
      ),
    followUps: z
      .array(FollowUpInput)
      .max(MAX_FOLLOW_UPS)
      .default([])
      .describe(
        'Review, plan review and QA steps only: recorded as non-blocking findings; no task is filed. Prefer findings with blocking: false.',
      ),
    builderCalls: z
      .array(BuilderCall)
      .max(MAX_BUILDER_CALLS)
      .optional()
      .describe(
        "Plan and plan review steps only. The builder alone owns seven things: money (owns money), a move with no undo (one_way_door), the agent's guardrails: the git guard, Codex rules, sandbox profiles, judge policy, trust grants, standing approvals, .mcp.json, hooks and CI workflows (guardrails), what the product does or how it looks and what done means (product_and_taste), a promise in the builder's name such as a release or a first message to someone (promise), a sign-in, credential or host command only a person can give (your_hands), and a spent budget (out_of_moves). A plan step always sends this: one { owns, call } per decision its brief needs from the builder, or [] when it needs nothing, so the build can start without waiting. A plan review always sends it too: the calls the plan makes that its brief does not declare, or [] when there are none. A plan review that leaves it out sends the plan to the builder.",
      ),
  }),
  resize_task: z.object({
    opId: OpId,
    rigor: z.enum(Rigor).describe('The rigor the task should run at from here on.'),
    why: z
      .string()
      .min(1)
      .max(300)
      .describe('One or two sentences on why, which the builder reads.'),
  }),
  wait_on_prerequisite: z.object({
    opId: OpId,
    taskId: TaskId.optional().describe(
      'The prerequisite: the task you filed with propose (its taskId is in the answer) or an existing task of this project. Give exactly one of taskId, branch and commit.',
    ),
    branch: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(
        'Instead of taskId: the lane branch (10db/lane/<id>) that holds work you need and has not landed. 10db finds the task that owns it, and you wait on that task.',
      ),
    commit: z
      .string()
      .regex(/^[0-9a-f]{7,64}$/i)
      .optional()
      .describe(
        'Instead of taskId: a commit, on a lane branch that has not landed, that holds work you need. 10db finds the task that owns that lane, and you wait on it.',
      ),
    why: z
      .string()
      .min(1)
      .max(300)
      .describe('One or two sentences on what your task needs from it, which the builder reads.'),
  }),
  report_pages: z.object({
    opId: OpId,
    routes: z
      .array(z.string().min(1).max(512))
      .min(1)
      .max(REPORTED_ROUTES_MAX)
      .describe(
        "Paths on the app, such as /people/42 or /people?tab=all: each loaded for this turn's pictures.",
      ),
    stories: z
      .array(PageStory)
      .max(REPORTED_ROUTES_MAX)
      .optional()
      .describe(
        "Optional: up to 12 steps per route that show the change behind clicks; each story's route is kept with the call's routes, and a story on a route that is refused is refused with it. The steps run twice (a rehearsal now and a replay when the task is done) as the dev login's test user, so they must be safe to repeat.",
      ),
  }),
} as const satisfies Record<McpToolName, z.ZodType>;

export const McpToolOutputs = {
  get_plan_section: z.object({
    ref: z.string(),
    document: z.string(),
    revision: z.int().min(1),
    title: z.string(),
    text: z.string(),
  }),
  get_plan_entry: z.union([
    PlanEntryOutput,
    z.object({
      kind: z.literal('decision'),
      key: z.string(),
      question: z.string(),
      choice: z.string(),
      rationale: z.string(),
      alternatives: z.array(PlanAlternative),
      quote: z.string().nullable(),
      lasting: z.boolean(),
      state: z.string(),
    }),
    z.object({
      kind: z.literal('question'),
      key: z.string(),
      text: z.string(),
      for: z.string(),
      blocks: z.string().nullable(),
    }),
    /** An imported review finding; `revision` is the record's number, as `get_plan_section` reads it. */
    z.object({
      kind: z.literal('finding'),
      key: z.string(),
      document: z.string().nullable(),
      revision: z.int().min(1).nullable(),
      section: z.string().nullable(),
      reviewer: z.string(),
      severity: z.string(),
      text: z.string(),
      state: z.string(),
    }),
  ]),
  find_plan_entries: z.object({
    hits: z.array(
      z.object({
        kind: z.enum(PlanSearchKind),
        key: z.string(),
        title: z.string(),
        snippet: z.string(),
        /** A section hit's revision, the latest, to pass to `get_plan_section`; null for the rest. */
        revision: z.int().min(1).nullable(),
      }),
    ),
    empty: z.boolean(),
  }),
  get_context: ContextPack,
  find_knowledge: z.object({
    results: z.array(KnowledgeHit),
    /** Absent in a result recorded before principles were searchable. */
    principles: z.array(PrincipleHit).default([]),
    empty: z.boolean(),
  }),
  ask_human: z.object({
    // Null when no Inbox item was raised.
    inboxId: InboxItemId.nullable(),
    answer: z.string(),
    note: z.string().nullable(),
    /** True when the answer is the lane's own assumed option, not a person's reply. */
    assumed: z.boolean().default(false),
  }),
  record_decision: z.object({ decisionId: DecisionId }),
  // A result recorded before self-filing or principles has neither id; it still parses.
  propose: z.object({
    proposalId: ProposalId,
    /**
     * The task 10db filed to the Icebox by itself, or the open task the proposal repeats; null when a card
     * was raised for a person.
     */
    taskId: TaskId.nullable().default(null),
    principleId: PrincipleId.nullable().default(null),
    /** What 10db did with a proposal that repeats open work or names no harm; null when it raised a card or filed it. */
    note: z.string().nullable().default(null),
  }),
  report_deviation: z.object({
    deviationId: DeviationId,
    /** The paths of `leaveUncommitted` 10db now leaves out of the step's uncommitted changes. */
    leftUncommitted: z.array(z.string()).default([]),
    /** Why none of the named paths was left, when some were named; null otherwise. */
    instruction: z.string().nullable().default(null),
  }),
  file_follow_up: z.object({
    /** Null when the harm it named earns no task: nothing was filed, and `note` says where it goes instead. */
    taskId: TaskId.nullable(),
    title: z.string(),
    note: z.string().nullable().default(null),
  }),
  request_claim: z.discriminatedUnion('granted', [
    z.object({
      granted: z.literal(true),
      claimId: ClaimId,
      /**
       * The uncommitted edits the task that held the claim before left there, which stay that task's;
       * null when none were handed over.
       */
      instruction: z.string().nullable().default(null),
    }),
    z.object({
      granted: z.literal(false),
      /** The task holding the claim; null when no task does, as for a migrations hazard held back. */
      heldBy: WorkstreamId.nullable(),
      /** The card about it; null when the agent can fix the cause itself, as the instruction says. */
      inboxId: InboxItemId.nullable(),
      /**
       * True while the wait goes on: the call answers before the session's tool timeout and the agent
       * calls again with the same opId. False (or absent, in a result recorded before this field) for
       * a refusal: the builder made this task give up claims to end a claim deadlock, or the
       * migrations hazard is held back until the branch holds its base.
       */
      waiting: z.boolean().default(false),
      /** What to do next; null only in a result recorded by an older build. */
      instruction: z.string().nullable().default(null),
    }),
  ]),
  install_dependencies: z.object({
    /** True when the manifests are resolved, the lockfile is written and every package resolves. */
    installed: z.boolean(),
    /** The files the install changed in the copy (the lockfile among them), which the lane commits. */
    changed: z.array(z.string()).default([]),
    /** The install's log; null when nothing ran. */
    logPath: z.string().nullable().default(null),
    /** What to do next. */
    instruction: z.string(),
  }),
  merge_base: z.object({
    result: z.enum(MergeBaseResult),
    /** The files the lane must look at: those with conflict markers, or those in the merge's way. */
    files: z.array(z.string()).default([]),
    /** What to do next. */
    instruction: z.string(),
  }),
  commit: z.object({
    sha: z.string().regex(/^[0-9a-f]{40}$/),
    alreadyCommitted: z.boolean(),
    /** The notes the call sent, echoed so the lane sees they were kept. */
    watchpointNotes: WatchpointNotes.default([]),
  }),
  restore_committed: z.object({
    /** The files now back at their committed content (a file the commit lacks is removed). */
    restored: z.array(z.string()),
    /** The files left as they were, each with why. */
    refused: z.array(z.object({ path: z.string(), reason: z.string() })),
    /** What to do next. */
    instruction: z.string(),
  }),
  record_evidence: z.object({ evidenceId: EvidenceId }),
  /** `handoffId` is null when 10db refused a handoff it had not asked for: nothing is recorded, and `instruction` says what to do instead. */
  write_handoff: z.object({ handoffId: HandoffId.nullable(), instruction: z.string() }),
  /** `kept` is false when the call was refused; `message` says why, or how far the session may go. */
  keep_context: z.object({ kept: z.boolean(), message: z.string() }),
  report_blocked: z.object({ ok: z.boolean(), message: z.string() }),
  complete_step: z.object({
    instruction: z.string(),
    /** Always empty: no task is filed for a finding. Results recorded when tasks were filed name them. */
    followUps: z.array(z.object({ taskId: TaskId, title: z.string() })).default([]),
  }),
  resize_task: z.object({
    /** False when the call was refused; `message` says why, or what the task now runs at. */
    resized: z.boolean(),
    message: z.string(),
  }),
  wait_on_prerequisite: z.object({
    /** False when the call was refused or nothing is left to wait for; `message` says why and what to do. */
    waiting: z.boolean(),
    message: z.string(),
  }),
  report_pages: z.object({
    /** The routes kept for this turn's (or this run's) pictures. */
    accepted: z.array(z.string()),
    refused: z.array(z.object({ route: z.string(), reason: z.string() })),
    /** Accepted pages without a usable before or a story. Only a verified replay can show these. */
    needsStory: z.array(z.string()).default([]),
    /** Each reported story's rehearsal answer; empty when none was reported. */
    stories: z.array(StoryAnswer).default([]),
  }),
} as const satisfies Record<McpToolName, z.ZodType>;
