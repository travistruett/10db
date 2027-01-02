import type {
  TaskAttachmentId,
  TaskAttachmentKind,
  TaskLinkId,
  AaModelDto,
  AcceptanceDetail,
  GateCheckDetail,
  LandingDetail,
  WatchpointDetail,
  EvalCoverageDetail,
  ChatContextLimit,
  ChatId,
  NestedKnows,
  ConversationFileId,
  ConversationId,
  ConversationItemAuthor,
  ConversationItemId,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  AbandonStep,
  AccountId,
  AppUrl,
  AppVerdict,
  PassCopyWait,
  AccountSettings,
  AreaDef,
  BaseGateVerdictId,
  BaseVerdict,
  BatchFailure,
  WorkstreamFailure,
  BatchId,
  BatchState,
  CellSetting,
  CiStopped,
  FixBatchKind,
  BoardColumnId,
  ClaimId,
  ClaimKind,
  DecisionId,
  DeviceId,
  EvalLiveRunId,
  EvalLiveRunState,
  EvalLiveSpend,
  EvalSuiteKey,
  EvalSweepId,
  EvalSweepKind,
  EvalSweepReason,
  EvalSweepState,
  DevicePlatform,
  PushSubscriptionId,
  DesignCheckId,
  DesignCheckPurpose,
  DesignCheckShot,
  Delivery,
  DeviationId,
  Effort,
  ExternalKind,
  EvidenceId,
  EvidenceKind,
  StoredRequiredChecks,
  FailingCheckDto,
  GoalBudget,
  GoalCriterionId,
  GoalId,
  GoalState,
  CriterionCheck,
  CriterionState,
  HandoffCause,
  HandoffId,
  HandoffInput,
  HazardDef,
  RecordedAnswer,
  InboxItemId,
  InboxKind,
  InboxOption,
  InboxState,
  CardDecider,
  InboxTarget,
  JudgeCallId,
  KindId,
  KnowledgeScope,
  KnowledgeTags,
  LandingGroupId,
  LinearEventKind,
  LinearPostId,
  LinearPostState,
  JudgeDecision,
  JudgeOutcome,
  McpVerdict,
  ModelSetting,
  ModelStatus,
  ModelTier,
  CloseStep,
  PassCloseRequest,
  PassId,
  PassNotice,
  PassCopyDependencies,
  PassCopyState,
  PassCopyStep,
  PassLandStep,
  PassLandWait,
  PassPreview,
  PassPreviewMarkId,
  PassState,
  PassTurnCheck,
  PassTurnEnding,
  PassTurnId,
  TakeOutStep,
  PictureFormat,
  StoryRehearsal,
  StoryStep,
  TaskPageReportId,
  SkippedActionId,
  AssumptionId,
  AssumptionOutcome,
  CriterionPhase,
  CriterionVerifier,
  SkipListingId,
  SkipKind,
  SkipSource,
  LimitName,
  ModelProfileId,
  NextAction,
  Notice,
  PermissionRuleId,
  PersonaId,
  PersonId,
  PersonContactId,
  RoutedBy,
  SendMode,
  SendState,
  StakeholderSendId,
  AskedQuestion,
  OutboundHit,
  PrincipleId,
  PrincipleKind,
  PrincipleStatus,
  ProfileSource,
  ProjectFileSnapshot,
  ProjectIcon,
  ProjectId,
  ProjectLanding,
  ProposalId,
  CopyId,
  CopyName,
  CopyStep,
  CopyWait,
  PullRequestChecks,
  PullRequestMergeBlocked,
  PullRequestState,
  ProposalKind,
  Provider,
  QuestionCategory,
  FixBy,
  RigorSource,
  Ships,
  KindSkill,
  Rigor,
  RoutingRuleId,
  SessionId,
  SessionMode,
  Severity,
  SourceId,
  SourceKind,
  StepRole,
  SupportedAccountKind,
  TaskId,
  VerdictSource,
  TaskScreenId,
  ScreenKind,
  RoutePictureVerdict,
  ScreenTheme,
  ScreenViewport,
  LiveBox,
  ScreensMatrix,
  CodexHarnessSettings,
  TaskKind,
  TaskLanding,
  TaskMessageId,
  TaskStatus,
  ToolAccess,
  ToolOpId,
  Urgency,
  WorkspaceMode,
  WorkstreamId,
  WorkPlace,
  WorkstreamState,
  WorkstreamStep,
  AnchorResult,
  BundleOrigin,
  PlanAnchor,
  PlanEntryKind,
  PlanEntryState,
  SectionIndexEntry,
  ShapeAttachmentId,
  ShapeAttachmentRevisionId,
  ShapeEntryId,
  ShapeEntryVersionId,
  ShapeFindingReviewer,
  TaskContextCheckId,
  ShapeFindingId,
  ShapeFindingKind,
  ShapeFindingSeverity,
  ShapeFindingState,
  ShapeId,
  ShapeAcceptId,
  ShapeLinkId,
  ShapeQuestionId,
  ShapeOrigin,
  ShapeProposalId,
  ShapeProposalKind,
  ShapeProposalState,
  ShapeState,
  TrustGrantId,
  TrustPrecedentId,
  PrecedentScope,
  PrecedentState,
  GuestAdapter,
  ReviewGenerationId,
  ReviewCropState,
  ReviewGenerationState,
  ReviewLabel,
  ReviewLinkId,
  ReviewLinkState,
  ReviewNoteId,
  ReviewPick,
  ReviewSendId,
  FindingConfidence,
  FindingLens,
  FindingSize,
  FindingSource,
  ProposedDecision,
  FindingState,
  FindingVerdict,
  StoredClaim,
  ReportSetAside,
  ResearchFindingId,
  ResearchRunId,
  ResearchRunState,
  ResearchSearchMode,
  ResearchTopicId,
  QaChecklistItemId,
  ResearchTrigger,
  TellMe,
  TopicRhythm,
  TopicSource,
  TopicState,
  ResearchProjects,
  ReplayDecision,
  ReplayQuestion,
  FrictionEntryId,
  FrictionKind,
  FrictionVerdict,
  InterviewDraft,
  InterviewEvidence,
  InterviewId,
  InterviewQuestion,
  InterviewState,
} from '@10db/contracts';
import { ConversationItemKind, EventType, USAGE_HANDOFF_AT } from '@10db/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  customType,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { OpenRouterMeasureKind } from './openrouter-measure-kind';
import type { Json } from './json';

const createdAt = () => text('created_at').notNull();
const updatedAt = () => text('updated_at').notNull();
/** A record's `KnowledgeTags`; a record written before it had any applies everywhere in its scope. */
const tags = () =>
  text('tags', { mode: 'json' })
    .$type<KnowledgeTags>()
    .notNull()
    .default({ parts: [], kinds: [], stages: [] });
/** When someone last said what a record applies to, everywhere included; null while nobody has. */
const tagsCheckedAt = () => text('tags_checked_at');

/**
 * A workstream's step plan, as JSON text. A step stored before a field was added reads back with
 * that field's default, the one the contract gives it: `earlier` [], `sentBack` 0 and `setting` null. Nothing else
 * is checked here, so one odd row can't stop the board from loading.
 */
const workstreamSteps = customType<{ data: WorkstreamStep[]; driverData: string }>({
  dataType: () => 'text',
  toDriver: (steps) => JSON.stringify(steps),
  fromDriver: (stored) =>
    (JSON.parse(stored) as Partial<WorkstreamStep>[]).map(
      (step) => ({ earlier: [], sentBack: 0, setting: null, ...step }) as WorkstreamStep,
    ),
});

/** App-wide settings keyed by name; values are JSON validated by their readers. */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').$type<AccountId>().primaryKey(),
    kind: text('kind').$type<SupportedAccountKind>().notNull(),
    label: text('label').notNull(),
    payer: text('payer').notNull(),
    /** The email (subscription) or organization (keyed) a session must report; null when none is compared. */
    expectedIdentity: text('expected_identity'),
    /** The Claude Code config directory its sessions run on; null is Claude Code's default (the default account only). */
    configDir: text('config_dir'),
    /** The Keychain account (under the daemon's own service) of the secret, for kinds that have one. */
    secretRef: text('secret_ref'),
    /** `sha256:` and 16 hex digits of the secret 10db last stored: the account's identity for keyed kinds. */
    secretFingerprint: text('secret_fingerprint'),
    settings: text('settings', { mode: 'json' }).$type<AccountSettings>().notNull(),
    laneCap: integer('lane_cap').notNull(),
    monthlyCapUsd: real('monthly_cap_usd'),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('accounts_label_idx').on(t.label)],
);

export const projects = sqliteTable('projects', {
  id: text('id').$type<ProjectId>().primaryKey(),
  name: text('name').notNull(),
  repoPath: text('repo_path').notNull().unique(),
  /** The builder's uploaded icon; its bytes are a file in the data dir named by the sha. Null shows initials. */
  icon: text('icon', { mode: 'json' }).$type<ProjectIcon>(),
  /** When the builder archived the project; null while it is live. An archived project keeps every row. */
  archivedAt: text('archived_at'),
  gateCommand: text('gate_command'),
  changedCheckCommand: text('changed_check_command'),
  /** Runs in place of the gate when the base has required checks; set only with a gate command. */
  precheckCommand: text('precheck_command'),
  /** Files and folders (ending in `/`) a command makes; a base merge takes their conflicts from the base. */
  generatedPaths: text('generated_paths', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  /** Rebuilds `generated_paths` under the gate's sandbox; set exactly when they are. */
  regenerateCommand: text('regenerate_command'),
  areas: text('areas', { mode: 'json' }).$type<AreaDef[]>().notNull(),
  hazards: text('hazards', { mode: 'json' }).$type<HazardDef[]>().notNull(),
  maxLanes: integer('max_lanes').notNull(),
  /** The harness the project runs on each account it uses, by account id; an account with no entry runs its kind's first. */
  harnesses: text('harnesses', { mode: 'json' })
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'`),
  accountId: text('account_id')
    .$type<AccountId>()
    .notNull()
    .references(() => accounts.id),
  /** The account the project left for its usage limit; 10db offers to move it back once that limit resets. */
  movedFromAccountId: text('moved_from_account_id')
    .$type<AccountId>()
    .references(() => accounts.id),
  /** When that limit resets, as the pause or the session reported it; null when nobody said. */
  moveBackAt: text('move_back_at'),
  /** The move was caused by a usage limit: 10db moves the project back by itself once the limit resets. */
  moveBackAutomatic: integer('move_back_automatic', { mode: 'boolean' }).notNull().default(false),
  /** The account 10db moves the project to on its own near its account's usage limit. */
  fallbackAccountId: text('fallback_account_id')
    .$type<AccountId>()
    .references(() => accounts.id),
  /** The share of the account's usage limit at which the project hands off. */
  usageHandoffAt: real('usage_handoff_at').notNull().default(USAGE_HANDOFF_AT),
  /** Lets the lane's sandboxed commands bind and connect on localhost. */
  sandboxLoopback: integer('sandbox_loopback', { mode: 'boolean' }).notNull().default(false),
  /** Gives the gate's and the lane's commands the Docker socket; 10db may turn it on, the builder either way. */
  sandboxDocker: integer('sandbox_docker', { mode: 'boolean' }).notNull().default(false),
  /** The builder turned `sandbox_docker` off by hand: 10db never turns it on by itself again. */
  sandboxDockerOptOut: integer('sandbox_docker_opt_out', { mode: 'boolean' })
    .notNull()
    .default(false),
  /** The builder's Claude settings JSON for the project's Claude lanes, as typed; null for none. */
  claudeHarnessSettings: text('claude_harness_settings'),
  /** The Codex features the builder switched for the project's Codex lanes; null for none. */
  codexHarnessSettings: text('codex_harness_settings', {
    mode: 'json',
  }).$type<CodexHarnessSettings>(),
  handoffPct: integer('handoff_pct').notNull(),
  nudgePct: integer('nudge_pct').notNull(),
  humanWaitMinutes: integer('human_wait_minutes').notNull(),
  /** The rigor a task gets when nothing else sets one. */
  defaultRigor: text('default_rigor').$type<Rigor>().notNull().default('standard'),
  budgetCeiling: real('budget_ceiling'),
  /** Flakes at which a vitest file is set aside in 10db's own checks; null never. */
  flakeQuarantineAfter: integer('flake_quarantine_after'),
  /** Dollars of 10db's own work a day on a metered account before new sessions of it wait. */
  autoCeilingUsd: real('auto_ceiling_usd').notNull().default(10),
  /** Share of a plan's limit 10db's own work may use in a day before new sessions of it wait. */
  autoCeilingShare: real('auto_ceiling_share').notNull().default(0.1),
  /** Sessions of 10db's own work a day, on a plan that reported no share, before new ones wait. */
  autoCeilingSessions: integer('auto_ceiling_sessions').notNull().default(20),
  /** A free lane starts the top Ready task on its own. */
  autoStart: integer('auto_start', { mode: 'boolean' }).notNull().default(false),
  /** The most tasks the lane pull starts in a day. */
  autoStartPerDay: integer('auto_start_per_day').notNull().default(10),
  /** A run's repeat of a question the builder answered gets that answer. */
  answerFromRecords: integer('answer_from_records', { mode: 'boolean' }).notNull().default(false),
  delivery: text('delivery').$type<Delivery>().notNull().default('local'),
  baseBranch: text('base_branch').notNull().default('main'),
  /** What a finished task's pull request does unless its task says otherwise. */
  landing: text('landing').$type<ProjectLanding>().notNull().default('merge'),
  /** The branch of origin new tasks land in when `landing` is `branch`; null otherwise. */
  landingBranch: text('landing_branch'),
  prTitlePrefix: text('pr_title_prefix'),
  /** A pass's pull request shows each signed-off page's before and after pictures; off by default. */
  prPictures: integer('pr_pictures', { mode: 'boolean' }).notNull().default(false),
  /** Whether a new task asks the builder to check it once it lands; each task keeps its own. */
  builderChecks: integer('builder_checks', { mode: 'boolean' }).notNull().default(false),
  /** Command prefixes a lane runs without a permission card, beyond the gate command. */
  allowedCommands: text('allowed_commands', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  /**
   * Where a new task works unless it says otherwise; each task keeps its own (`tasks.workspace_mode`).
   * insertProject always writes this, `delivery` and `local_copies` together, resolved by
   * `ProjectInput`; the column defaults serve only a row written without the store, and with
   * `delivery` local and `local_copies` off they describe a row patchProject would refuse.
   */
  workspaceMode: text('workspace_mode').$type<WorkspaceMode>().notNull().default('worktree'),
  /** Ignored directories of the main checkout a new worktree gets copies of. */
  worktreeSeed: text('worktree_seed', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'["node_modules"]'`),
  /** Area and hazard names whose tasks are proposed a separate copy. */
  isolate: text('isolate', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'["migrations","deps"]'`),
  /** Allows a separate copy for a task of a local-delivery project. */
  localCopies: integer('local_copies', { mode: 'boolean' }).notNull().default(false),
  /** Run when a copy is retired; required while `local_copies` is on. */
  copyTeardownCommand: text('copy_teardown_command'),
  /** Whether a separate copy runs the start command for an app of its own. */
  copiesRunApp: integer('copies_run_app', { mode: 'boolean' }).notNull().default(false),
  /** Where the builder's dev server answers, a loopback origin; null when the project has not said. */
  appUrl: text('app_url').$type<AppUrl>(),
  /** Prints the address that signs the browser for pictures in; null when the app needs no sign-in. */
  devLoginCommand: text('dev_login_command'),
  /** A CSS selector that shows once a page has loaded; a picture waits for it. Null when the project has not said. */
  readySelector: text('ready_selector'),
  /** Serves the app at its address while a pass is open; null when the builder runs it. */
  previewCommand: text('preview_command'),
  /** Brings the dev stack up when a picture or the dev login finds the app address down; null when the builder keeps it up. */
  appStartCommand: text('app_start_command'),
  /** Applies pending migrations to the dev database after a landing brings them; null when the project has not said. */
  migrateCommand: text('migrate_command'),
  /** The viewports and themes a page's pictures are taken in. */
  screens: text('screens', { mode: 'json' })
    .$type<ScreensMatrix>()
    .notNull()
    .default(sql`'{"viewports":[{"width":1440,"height":900}],"themes":["default"]}'`),
  /** Page names the builder left out of a Workbench rebuild; the setup never counts them as new. */
  leftOutPages: text('left_out_pages', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  /** Hosts a reviewer's browser may call from a shared copy. */
  guestBrowserHosts: text('guest_browser_hosts', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  /** The declared adapter; null reads as the contract's defaults, so they can change for a project that never chose. */
  guestAdapter: text('guest_adapter', { mode: 'json' }).$type<GuestAdapter>(),
  /**
   * The committed `10db.json` as last read; null when the repository has none. Its commands are applied
   * over the columns on every read (`toProjectDto`) and never written into them.
   */
  projectFile: text('project_file', { mode: 'json' }).$type<ProjectFileSnapshot>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One branch and one pull request (batch delivery spec §3). The partial unique index allows one
 * unfinished shared batch per project, and any number of worktree batches; its state list matches
 * UNFINISHED_BATCH_STATES.
 */
export const batches = sqliteTable(
  'batches',
  {
    id: text('id').$type<BatchId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    state: text('state').$type<BatchState>().notNull(),
    branch: text('branch'),
    /** The branch the batch is cut from and its pull request targets. */
    baseBranch: text('base_branch').notNull(),
    /** Whether the pull request merges by itself once its required checks pass. */
    autoMerge: integer('auto_merge', { mode: 'boolean' }).notNull().default(false),
    baseSha: text('base_sha'),
    /** The GitHub `owner/name` from `gh repo view`, recorded at cut. */
    repo: text('repo'),
    prUrl: text('pr_url'),
    /** Whether the pull request is a draft, as made or last read; null until then. A pass's opens as one. */
    prDraft: integer('pr_draft', { mode: 'boolean' }),
    gateExitCode: integer('gate_exit_code'),
    gateLogPath: text('gate_log_path'),
    /** The shipping gate's process-group leader and its OS start time, so recovery can kill an orphaned gate. */
    gatePid: integer('gate_pid'),
    gatePidStart: text('gate_pid_start'),
    failure: text('failure').$type<BatchFailure>(),
    /**
     * The real path of the batch's worktree. Set in the CUTTING insert and cleared only once the
     * batch has finished, so an unfinished row without one is a shared batch.
     */
    worktreePath: text('worktree_path'),
    /**
     * Where a shared batch's cut found the builder's checkout, so the daemon can switch it back
     * when the batch ends: the branch it was on, or null when HEAD was detached, and the commit.
     * Cleared once the switch back is done or declined; a worktree batch never sets them.
     */
    returnBranch: text('return_branch'),
    returnSha: text('return_sha'),
    /**
     * What the PR watcher last read of the pull request. All null until the first read; the status
     * is whole once `prCheckedAt` is set. `prUnknownReason` is set only while the state is unknown.
     */
    prState: text('pr_state').$type<PullRequestState>(),
    prChecks: text('pr_checks').$type<PullRequestChecks>(),
    prFailingChecks: text('pr_failing_checks', { mode: 'json' }).$type<FailingCheckDto[]>(),
    prCheckedAt: text('pr_checked_at'),
    prUnknownReason: text('pr_unknown_reason'),
    /** The pull request's required checks as the watch last read them; kept on the root batch. */
    prRequired: text('pr_required', { mode: 'json' }).$type<StoredRequiredChecks>(),
    /** Why GitHub will not merge the pull request as it is (`conflicts` or `behind`), or `queued`: it waits in the merge queue. */
    prMergeBlocked: text('pr_merge_blocked').$type<PullRequestMergeBlocked>(),
    /**
     * A fix batch's root batch and the pull request head it fixes: a CI fix, or a step that resolves a
     * conflict. Null on any other batch.
     */
    ciFixOf: text('ci_fix_of')
      .$type<BatchId>()
      .references((): AnySQLiteColumn => batches.id),
    ciFixHead: text('ci_fix_head'),
    /** Which of the two a fix batch is; null on one stored without it, which the index holds to nothing. */
    ciFixKind: text('ci_fix_kind').$type<FixBatchKind>(),
    /** Why 10db stopped fixing the pull request's failing checks. */
    ciStopped: text('ci_stopped').$type<CiStopped>(),
    /** The Workbench pass whose batch this is; null for any other batch. */
    passId: text('pass_id')
      .$type<PassId>()
      .references((): AnySQLiteColumn => passes.id),
    /** What stands about the batch that its tasks show (a conflict with the base); no card is raised for it. */
    notices: text('notices', { mode: 'json' })
      .$type<Notice[]>()
      .notNull()
      .default(sql`'[]'`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('batches_project_idx').on(t.projectId),
    // One fix of each kind per root and head. SQLite counts NULL kinds as distinct.
    uniqueIndex('batches_ci_fix_idx')
      .on(t.ciFixOf, t.ciFixHead, t.ciFixKind)
      .where(sql`ci_fix_of IS NOT NULL AND ci_fix_head IS NOT NULL`),
    uniqueIndex('batches_one_unfinished')
      .on(t.projectId)
      .where(sql`state IN ('CUTTING', 'OPEN', 'SHIPPING', 'FAILED') AND worktree_path IS NULL`),
    uniqueIndex('batches_pass_idx')
      .on(t.passId)
      .where(sql`pass_id IS NOT NULL`),
  ],
);

/**
 * A separate copy's landing journal, one row per copy batch. A batch is a local copy exactly when it has
 * a row, written in the cut's own insert; a step's row is written before it acts.
 */
export const localCopies = sqliteTable('local_copies', {
  batchId: text('batch_id')
    .$type<BatchId>()
    .primaryKey()
    .references(() => batches.id, { onDelete: 'cascade' }),
  copyId: text('copy_id').$type<CopyId>().notNull(),
  /** The copy's readable name, kept because its title and project can be renamed; null until named. */
  copyName: text('copy_name').$type<CopyName>(),
  step: text('step').$type<CopyStep>().notNull(),
  baseTip: text('base_tip'),
  candidate: text('candidate'),
  attempt: integer('attempt').notNull().default(0),
  wait: text('wait').$type<CopyWait>(),
  /** The paths or branch the wait's card names. */
  waitDetail: text('wait_detail', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  retryAt: text('retry_at'),
  /** The teardown command, pinned at the cut. */
  teardownCommand: text('teardown_command').notNull(),
  /** The commit the teardown runs from, set when the batch opens. */
  teardownSha: text('teardown_sha'),
  updatedAt: updatedAt(),
});

/**
 * The separate copy of a pull-request batch's worktree: its id, readable name and pinned teardown,
 * written with the batch. It has no landing journal, so `local_copies` stays the local landings alone.
 */
export const pullRequestCopies = sqliteTable('pull_request_copies', {
  batchId: text('batch_id')
    .$type<BatchId>()
    .primaryKey()
    .references(() => batches.id, { onDelete: 'cascade' }),
  copyId: text('copy_id').$type<CopyId>().notNull(),
  copyName: text('copy_name').$type<CopyName>().notNull(),
  /** The teardown command, pinned at the start; empty when the project had none. */
  teardownCommand: text('teardown_command').notNull(),
  /** The commit the teardown runs from, set when the batch opens. */
  teardownSha: text('teardown_sha'),
  /** When the teardown ran and the worktree went; null while the copy is live. */
  retiredAt: text('retired_at'),
  updatedAt: updatedAt(),
});

/** Columns the builder names and orders; a task in one is parked: never picked, never launched. */
export const boardColumns = sqliteTable(
  'board_columns',
  {
    id: text('id').$type<BoardColumnId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('board_columns_name_idx').on(t.projectId, t.name)],
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').$type<TaskId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    /**
     * The few words the Board's card shows for a long title, with the title they were made from: once the
     * title changes they no longer count. Null while none were made.
     */
    shortTitle: text('short_title', { mode: 'json' }).$type<{ name: string; of: string }>(),
    /** One optional sentence on why the task matters; empty when none was given. */
    why: text('why').notNull().default(''),
    description: text('description').notNull(),
    acceptanceCriteria: text('acceptance_criteria', { mode: 'json' }).$type<string[]>().notNull(),
    areas: text('areas', { mode: 'json' }).$type<string[]>().notNull(),
    /** The rigor set on the task; null follows the project's default and the task's kinds. */
    rigor: text('rigor').$type<Rigor>(),
    /** Who set `rigor`; null while the task has none. */
    rigorSource: text('rigor_source').$type<RigorSource>(),
    /** The reason the one who set `rigor` gave. */
    rigorReason: text('rigor_reason'),
    kinds: text('kinds', { mode: 'json' })
      .$type<TaskKind[]>()
      .notNull()
      .default(sql`'[]'`),
    /** Keys of kinds taken off the task by hand; sizing never puts one back. */
    kindsOff: text('kinds_off', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    /** The fingerprint of the text the task was last sized for; null before the first sizing. */
    sizedFor: text('sized_for'),
    /** The fingerprint the judge still owes an answer for: set when sizing queues the task, cleared when that work ends other than by a stop. */
    sizingOwedFor: text('sizing_owed_for'),
    /** The judge calls whose answers sizing applied: the rigor call and one call per kind key. */
    sizingCalls: text('sizing_calls', { mode: 'json' })
      .$type<{ rigor: JudgeCallId | null; kinds: Record<string, JudgeCallId> }>()
      .notNull()
      .default(sql`'{"rigor":null,"kinds":{}}'`),
    /** The builder's effort for every step of the task; null is no pin. */
    effortPin: text('effort_pin').$type<Effort>(),
    /** The builder checks the task: its criteria go on the QA checklist once it lands. */
    builderChecks: integer('builder_checks', { mode: 'boolean' }).notNull().default(false),
    /** The accepted proposal this task was filed from; null for a task made by hand. */
    proposalId: text('proposal_id')
      .$type<ProposalId>()
      .references(() => proposals.id),
    /** Where the work lands: `base`, `branch` (named by `landingBranch`) or `hold`. */
    landing: text('landing').$type<TaskLanding['kind']>().notNull().default('base'),
    landingBranch: text('landing_branch'),
    status: text('status').$type<TaskStatus>().notNull(),
    boardOrder: real('board_order').notNull(),
    /** Set: parked in that human column. Null: planned, with its column derived from its state. */
    boardColumnId: text('board_column_id')
      .$type<BoardColumnId>()
      .references(() => boardColumns.id),
    /**
     * Where the task runs when next started: the project's checkout or a copy of its own. Read only
     * while the task can be started; a finished task's batch says where it ran.
     */
    workspaceMode: text('workspace_mode').$type<WorkspaceMode>().notNull(),
    /** Why the placement was proposed; null when it was chosen or took the project default. */
    placementReason: text('placement_reason'),
    /** The goal the task belongs to (goals spec §4); null for a task on its own. */
    goalId: text('goal_id')
      .$type<GoalId>()
      .references((): AnySQLiteColumn => goals.id),
    /** The landing the task shares a pull request with (Shape spec §10.4); null lands alone. */
    landingGroupId: text('landing_group_id')
      .$type<LandingGroupId>()
      .references((): AnySQLiteColumn => landingGroups.id),
    /** The builder's own model setting for the task; null is no override. */
    modelSetting: text('model_setting', { mode: 'json' }).$type<ModelSetting>(),
    /** The Workbench pass the task is in; null for a task outside every pass. */
    passId: text('pass_id')
      .$type<PassId>()
      .references((): AnySQLiteColumn => passes.id),
    /** A task taken out of a pass: its saved work, at `refs/10db/kept/<task id>`; null with none. */
    keptWorkSha: text('kept_work_sha'),
    /**
     * The pass branch tip that saved work was kept on; set with `kept_work_sha`. It and `kept_claims`
     * stay after the work goes back, until it lands or is forgotten.
     */
    keptBaseSha: text('kept_base_sha'),
    /**
     * The claims that own a lane run's kept paths, which a start asks for while the work is saved; `[]`
     * for other kept work.
     */
    keptClaims: text('kept_claims', { mode: 'json' })
      .$type<{ kind: ClaimKind; name: string }[]>()
      .notNull()
      .default([]),
    /** The pass that made this task for a page; null for a task the builder or a goal made. */
    madeByPassId: text('made_by_pass_id')
      .$type<PassId>()
      .references((): AnySQLiteColumn => passes.id),
    /**
     * The pass whose copy an earlier release ran this task's setup session in; no task is given one any more.
     * Such a task is never listed on the Board. Null for every other task.
     */
    copySetupPassId: text('copy_setup_pass_id')
      .$type<PassId>()
      .references((): AnySQLiteColumn => passes.id),
    /**
     * The project whose onboarding this task repairs: a task 10db makes and runs itself, in a worktree on the
     * onboarding branch, never listed on the Board. Null for every other task.
     */
    onboardingProjectId: text('onboarding_project_id')
      .$type<ProjectId>()
      .references((): AnySQLiteColumn => projects.id),
    /** The tracker the task's issue is in (`ExternalKind`); null for a task made by hand. */
    externalKind: text('external_kind').$type<ExternalKind>(),
    /** The issue's readable id (AMP-119). */
    externalId: text('external_id'),
    /** The tracker's own id for the issue, which an API call names it by. */
    externalIssueId: text('external_issue_id'),
    externalUrl: text('external_url'),
    /**
     * The task this one was filed to finish: set when a task ships at its retry limit, or an acceptance or Look
     * card is sent back. A task that reports to a tracker through its parent reads the parent here; null for any
     * other task, and for one made before this was recorded (its retry-limit parent is then found from the run).
     */
    followUpOfTaskId: text('follow_up_of_task_id')
      .$type<TaskId>()
      .references((): AnySQLiteColumn => tasks.id),
    /** The merged pull request that did the task outside its own runs; null otherwise. A reopened task drops it. */
    doneByPr: text('done_by_pr'),
    /** A merged pull request that appears to have done the task, while it is open; Auto-start leaves it alone. */
    maybeDoneBy: text('maybe_done_by', { mode: 'json' }).$type<{ url: string; title: string }>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('tasks_project_idx').on(t.projectId),
    // One issue is one task in a project; a NULL kind or id never collides.
    // A removed (cancelled) task keeps its link for history and no longer holds the issue.
    uniqueIndex('tasks_external_idx')
      .on(t.projectId, t.externalKind, t.externalId)
      .where(sql`${t.status} <> 'cancelled'`),
    index('tasks_goal_idx').on(t.goalId),
    index('tasks_landing_group_idx').on(t.landingGroupId),
  ],
);

/**
 * Tasks that land in one pull request (Shape spec §10.4): starting them together puts them in one
 * batch, and one started later joins that batch while it is open. Written by Shape's Convert.
 */
export const landingGroups = sqliteTable(
  'landing_groups',
  {
    id: text('id').$type<LandingGroupId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    /** The conversation that proposed it; null for a group made another way. */
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .references((): AnySQLiteColumn => shapes.id),
    /** The Accept that made it; null for a group made another way. */
    acceptId: text('accept_id')
      .$type<ShapeAcceptId>()
      .references((): AnySQLiteColumn => shapeAccepts.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('landing_groups_project_idx').on(t.projectId)],
);

export const taskDeps = sqliteTable(
  'task_deps',
  {
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    dependsOnId: text('depends_on_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.dependsOnId] })],
);

export const sources = sqliteTable('sources', {
  id: text('id').$type<SourceId>().primaryKey(),
  kind: text('kind').$type<SourceKind>().notNull(),
  ref: text('ref', { mode: 'json' }).$type<Record<string, Json>>().notNull(),
  createdAt: createdAt(),
});

export const proposals = sqliteTable('proposals', {
  id: text('id').$type<ProposalId>().primaryKey(),
  projectId: text('project_id')
    .$type<ProjectId>()
    .notNull()
    .references(() => projects.id),
  kind: text('kind').$type<ProposalKind>().notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  status: text('status').$type<'pending' | 'accepted' | 'rejected'>().notNull(),
  rationale: text('rationale'),
  /** The proposed principle, for a principle proposal. */
  principleId: text('principle_id')
    .$type<PrincipleId>()
    .references((): AnySQLiteColumn => principles.id),
  sourceId: text('source_id')
    .$type<SourceId>()
    .notNull()
    .references(() => sources.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const workstreams = sqliteTable(
  'workstreams',
  {
    id: text('id').$type<WorkstreamId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    batchId: text('batch_id')
      .$type<BatchId>()
      .references(() => batches.id),
    /**
     * Where the run works: its task's placement when the run was made, which can't change while the
     * run is active. Kept after the task's placement changes, so a shared lane stays one for good
     * (`sharedLaneRan`). Null on a row made before migration 0022; readers fall back to the task's.
     */
    workspaceMode: text('workspace_mode').$type<WorkspaceMode>(),
    state: text('state').$type<WorkstreamState>().notNull(),
    /** The running session was asked to hand off; cleared by every change of state. */
    handingOff: integer('handing_off', { mode: 'boolean' }).notNull().default(false),
    nextAction: text('next_action', { mode: 'json' }).$type<NextAction>().notNull(),
    attempt: integer('attempt').notNull(),
    recoveryAttempts: integer('recovery_attempts').notNull(),
    model: text('model').notNull(),
    effort: text('effort').$type<Effort>().notNull(),
    steps: workstreamSteps('steps')
      .notNull()
      .default(sql`'[]'`),
    stepIndex: integer('step_index').notNull().default(0),
    baseHead: text('base_head'),
    /**
     * The branch the workstream commits on, pinned when its first session starts and never read from
     * HEAD again; a batch's branch takes its place for batch work.
     */
    branch: text('branch'),
    /**
     * The lane branch a Your-folder run of a Commit Directly project with a gate commits on, pinned
     * with `branch` and never recomputed, so a project change mid-run never moves where its commits
     * go or whether they land. Null for a run that commits on `branch` itself.
     */
    laneBranch: text('lane_branch'),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: text('lease_expires_at'),
    fence: integer('fence').notNull(),
    /** The running gate's process-group leader and its OS start time, so recovery can kill an orphaned gate. */
    gatePid: integer('gate_pid'),
    gatePidStart: text('gate_pid_start'),
    currentSessionId: text('current_session_id').$type<SessionId>(),
    contextPct: real('context_pct'),
    pausedUntil: text('paused_until'),
    failureReason: text('failure_reason'),
    /** The kind of failure `failureReason` describes; null on a row that failed before kinds were kept. */
    failureKind: text('failure_kind').$type<WorkstreamFailure>(),
    lastActivityAt: text('last_activity_at'),
    /** When the builder put the queued workstream first in line; cleared once it gets a lane. */
    runNextAt: text('run_next_at'),
    /** What the run waits for besides the builder (another task's claim); cleared when the wait ends. */
    notice: text('notice', { mode: 'json' }).$type<Notice>(),
    /** 10db filed and started the run's task by itself (a fix task, a CI fix); every session of it counts against the daily ceiling. */
    selfStarted: integer('self_started', { mode: 'boolean' }).notNull().default(false),
    /**
     * How the run's sessions are told to hand off: `control`, the band a project that had tuned
     * nothing runs, or the project's percent pair when the run was made (`percent:35/50`). `percent`
     * once a session could not run that band, or showed a window too small for one. Null on a row
     * made before arms were recorded.
     */
    handoffArm: text('handoff_arm'),
    /**
     * The project ran a Linear project to done when the run was made. Stamped once, when the run is made, so
     * turning the loop off later never changes how a run already made finishes.
     */
    loop: integer('loop', { mode: 'boolean' }).notNull().default(false),
    /** When Auto-start's lane pull started the run; null for a run anything else started. */
    pulledAt: text('pulled_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('workstreams_state_idx').on(t.state),
    index('workstreams_task_idx').on(t.taskId),
    index('workstreams_batch_idx').on(t.batchId),
  ],
);

/**
 * A session runs a lane's workstream, a conversation, or both (a lane of a task with a thread), never
 * neither, so a Plan session takes the project's account and counts in its usage like a lane's.
 */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').$type<SessionId>().primaryKey(),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .references(() => workstreams.id),
    /** The conversation the session runs; a lane of a task with a thread names it beside its workstream. */
    conversationId: text('conversation_id')
      .$type<ConversationId>()
      .references((): AnySQLiteColumn => conversations.id),
    accountId: text('account_id')
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id),
    sequence: integer('sequence').notNull(),
    provider: text('provider').$type<Provider>().notNull(),
    providerSessionId: text('provider_session_id'),
    model: text('model').notNull(),
    effort: text('effort').$type<Effort>().notNull(),
    mode: text('mode').$type<SessionMode>().notNull(),
    mcpTokenHash: text('mcp_token_hash').notNull().unique(),
    pid: integer('pid'),
    /** The OS start time of `pid` (`ps -o lstart=`), so recovery never signals a reused PID. */
    pidStart: text('pid_start'),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    exitReason: text('exit_reason'),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    /**
     * The part of `input_tokens` that was written to the cache, so uncached input is `input_tokens`
     * less this.
     */
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    /** The model calls the session made: its own assistant messages on Claude, its turns on Codex. */
    calls: integer('calls').notNull().default(0),
    /** The most context, in tokens, any reading of the session showed; null before the first reading. */
    peakContextTokens: integer('peak_context_tokens'),
    /** Why the session chose to keep its context past a firm nudge; null when it never did. */
    keepReason: text('keep_reason'),
    /**
     * On a session that continues a handoff with a fresh conversation, the calls it made before its
     * first edit, commit or `complete_step`; null until then, and on every other session.
     */
    reorientCalls: integer('reorient_calls'),
    /** The milliseconds from the session state being built to that same first edit, commit or recorded step. */
    reorientMs: integer('reorient_ms'),
    /** The SDK's cumulative dollars for a metered account; null for a subscription. */
    costUsd: real('cost_usd'),
    contextPct: real('context_pct'),
    /**
     * The first context reading of a conversation that began from a handoff briefing, which its
     * handoff margin is measured from; null when it began bare. A resumed session copies it from
     * the session it resumes.
     */
    briefingBaselinePct: real('briefing_baseline_pct'),
    /**
     * Whether the conversation began from a handoff briefing. Kept apart from the baseline, so a
     * session resumed before the briefed session's first reading still knows to take one.
     */
    briefed: integer('briefed', { mode: 'boolean' }).notNull().default(false),
    /** 10db started the session's work by itself, so it counts against the project's daily ceiling. */
    selfStarted: integer('self_started', { mode: 'boolean' }).notNull().default(false),
    /**
     * The rise of the plan's limit while the session ran, as a share of it (0 to 1); null when the
     * plan reported too little to measure, and always null on a metered account, which counts dollars.
     */
    limitShare: real('limit_share'),
    /**
     * The builder's harness settings the session started with, as compact JSON: the project's Claude
     * settings on a Claude session, its Codex feature switches (`{"features":{…}}`) on a Codex one; null
     * when there were none.
     */
    harnessSettings: text('harness_settings'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('sessions_workstream_idx').on(t.workstreamId),
    index('sessions_conversation_idx').on(t.conversationId),
    index('sessions_account_started_idx').on(t.accountId, t.startedAt),
    check(
      'sessions_has_owner',
      sql`${t.conversationId} IS NOT NULL OR ${t.workstreamId} IS NOT NULL OR ${t.endedAt} IS NOT NULL`,
    ),
  ],
);

export const handoffs = sqliteTable('handoffs', {
  id: text('id').$type<HandoffId>().primaryKey(),
  workstreamId: text('workstream_id')
    .$type<WorkstreamId>()
    .notNull()
    .references(() => workstreams.id),
  sessionId: text('session_id')
    .$type<SessionId>()
    .notNull()
    .references(() => sessions.id),
  content: text('content', { mode: 'json' }).$type<HandoffInput>().notNull(),
  gitHead: text('git_head').notNull(),
  gitChangedFiles: text('git_changed_files', { mode: 'json' }).$type<string[]>().notNull(),
  gitCommits: text('git_commits', { mode: 'json' }).$type<string[]>().notNull(),
  /** Whether 10db asked for the handoff for the session's context or its account; null when it didn't ask. */
  cause: text('cause').$type<HandoffCause>(),
  createdAt: createdAt(),
});

/**
 * The moment a workstream's context first crossed each line, and what the workstream had spent up to
 * it, kept beside the context events, which are pruned.
 */
export const handoffCrossings = sqliteTable(
  'handoff_crossings',
  {
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    /** The line crossed, in tokens of context. */
    line: integer('line').notNull(),
    sessionId: text('session_id')
      .$type<SessionId>()
      .notNull()
      .references(() => sessions.id),
    crossedAt: text('crossed_at').notNull(),
    /** The workstream's totals up to the crossing, over every session it ran. */
    calls: integer('calls').notNull(),
    uncachedInputTokens: integer('uncached_input_tokens').notNull(),
    cacheWriteTokens: integer('cache_write_tokens').notNull(),
    cacheReadTokens: integer('cache_read_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workstreamId, t.line] })],
);

export const claims = sqliteTable(
  'claims',
  {
    id: text('id').$type<ClaimId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    /**
     * What the claim is exclusive within: the project, or for an area in a worktree project, the
     * batch. The default only lets SQLite add the column; every insert writes it.
     */
    scope: text('scope')
      .$type<ProjectId | BatchId>()
      .notNull()
      .default(sql`''`),
    kind: text('kind').$type<ClaimKind>().notNull(),
    name: text('name').notNull(),
    releasedAt: text('released_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('claims_active_unique')
      .on(t.scope, t.kind, t.name)
      .where(sql`released_at IS NULL`),
    index('claims_workstream_idx').on(t.workstreamId),
  ],
);

export const inboxItems = sqliteTable(
  'inbox_items',
  {
    id: text('id').$type<InboxItemId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    kind: text('kind').$type<InboxKind>().notNull(),
    state: text('state').$type<InboxState>().notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    options: text('options', { mode: 'json' }).$type<InboxOption[]>().notNull(),
    recommendation: text('recommendation'),
    category: text('category').$type<QuestionCategory>().notNull(),
    urgency: text('urgency').$type<Urgency>().notNull(),
    assignee: text('assignee').notNull(),
    /** Every handle the card is routed to, in routing order; `assignee` is the first. */
    assignees: text('assignees', { mode: 'json' }).$type<string[]>().notNull().default([]),
    /** What the rules alone gave when the card was made, so a fold compares like with like. */
    ruleAssignees: text('rule_assignees', { mode: 'json' }).$type<string[]>().notNull().default([]),
    routedBy: text('routed_by').$type<RoutedBy>().notNull().default('rule'),
    routeSuggestion: text('route_suggestion', { mode: 'json' }).$type<{
      personIds: PersonId[];
      confidence: number;
    }>(),
    detail: text('detail', { mode: 'json' }).$type<Record<string, Json>>(),
    answer: text('answer', { mode: 'json' }).$type<RecordedAnswer>(),
    foldKey: text('fold_key'),
    /**
     * What the card asks of the builder: `ask` or `status`. Null for a card stored before it was kept, and a
     * lane's question or permission, which are asks.
     */
    tier: text('tier').$type<'ask' | 'status'>(),
    /** Who decides the card; null as `tier` is. A status that escalates becomes the builder's. */
    decider: text('decider').$type<CardDecider>(),
    targets: text('targets', { mode: 'json' }).$type<InboxTarget[]>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('inbox_state_idx').on(t.state), index('inbox_fold_idx').on(t.projectId, t.foldKey)],
);

export const permissionRules = sqliteTable('permission_rules', {
  id: text('id').$type<PermissionRuleId>().primaryKey(),
  projectId: text('project_id')
    .$type<ProjectId>()
    .notNull()
    .references(() => projects.id),
  workstreamId: text('workstream_id').$type<WorkstreamId>(),
  toolName: text('tool_name').notNull(),
  pattern: text('pattern'),
  sourceInboxId: text('source_inbox_id').$type<InboxItemId>(),
  foundIn: text('found_in'),
  /** What wrote a rule 10db made on its own, such as `setup`; null for every rule a card or the builder made. */
  source: text('source'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const toolOps = sqliteTable(
  'tool_ops',
  {
    id: text('id').$type<ToolOpId>().primaryKey(),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    sessionId: text('session_id').$type<SessionId>().notNull(),
    opId: text('op_id').notNull(),
    tool: text('tool').notNull(),
    result: text('result', { mode: 'json' }).$type<Json>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('tool_ops_unique').on(t.workstreamId, t.opId)],
);

export const evidence = sqliteTable(
  'evidence',
  {
    id: text('id').$type<EvidenceId>().primaryKey(),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    kind: text('kind').$type<EvidenceKind>().notNull(),
    command: text('command'),
    exitCode: integer('exit_code'),
    summary: text('summary').notNull(),
    logPath: text('log_path'),
    commitShas: text('commit_shas', { mode: 'json' }).$type<string[]>().notNull(),
    /** The picture a `browser` evidence row records; null for every other kind. */
    screenId: text('screen_id')
      .$type<TaskScreenId>()
      .references(() => taskScreens.id),
    /** The reading an `acceptance`, `watchpoint` or `eval_coverage` row carries; null for every other kind. */
    detail: text('detail', { mode: 'json' }).$type<
      AcceptanceDetail | WatchpointDetail | EvalCoverageDetail | GateCheckDetail | LandingDetail
    >(),
    createdAt: createdAt(),
  },
  (t) => [index('evidence_workstream_idx').on(t.workstreamId)],
);

/**
 * What a gate run said of a commit on a project's base line: red with the failure keys it had, or green.
 * Append-only; per project and gate command only the newest 200 by commit date are kept.
 */
export const baseGateVerdicts = sqliteTable(
  'base_gate_verdicts',
  {
    id: text('id').$type<BaseGateVerdictId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    gateCommand: text('gate_command').notNull(),
    commitSha: text('commit_sha').notNull(),
    /** The commit's own date, ISO: retention orders by it, since a derived row can be written at an older commit. */
    committedAt: text('committed_at').notNull(),
    verdict: text('verdict').$type<BaseVerdict>().notNull(),
    /** The failure keys of a red verdict; `[]` for a green one. */
    keys: text('keys', { mode: 'json' }).$type<string[]>().notNull(),
    source: text('source').$type<VerdictSource>().notNull(),
    evidenceId: text('evidence_id')
      .$type<EvidenceId>()
      .notNull()
      .references(() => evidence.id),
    createdAt: createdAt(),
  },
  (t) => [index('base_gate_verdicts_line_idx').on(t.projectId, t.gateCommand, t.committedAt)],
);

/** The latest failing gate of a run in a worktree or copy, which two unrelated runs' agreement is read from. */
export const gateFailureRuns = sqliteTable(
  'gate_failure_runs',
  {
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .primaryKey()
      .references(() => workstreams.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    gateCommand: text('gate_command').notNull(),
    taskId: text('task_id').$type<TaskId>().notNull(),
    batchId: text('batch_id')
      .$type<BatchId>()
      .references(() => batches.id, { onDelete: 'cascade' }),
    baseBranch: text('base_branch').notNull(),
    /** `batch.baseSha` after the gate's base update. */
    base: text('base').notNull(),
    head: text('head').notNull(),
    keys: text('keys', { mode: 'json' }).$type<string[]>().notNull(),
    evidenceId: text('evidence_id')
      .$type<EvidenceId>()
      .notNull()
      .references(() => evidence.id),
    createdAt: createdAt(),
  },
  (t) => [index('gate_failure_runs_line_idx').on(t.projectId, t.gateCommand, t.baseBranch)],
);

export const decisions = sqliteTable(
  'decisions',
  {
    id: text('id').$type<DecisionId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .references(() => projects.id),
    question: text('question').notNull(),
    choice: text('choice').notNull(),
    rationale: text('rationale').notNull(),
    decidedBy: text('decided_by').notNull(),
    scope: text('scope').$type<KnowledgeScope>().notNull(),
    area: text('area'),
    /** What it applies to inside its scope: parts of the repository, kinds of work, stages. */
    tags: tags(),
    tagsCheckedAt: tagsCheckedAt(),
    supersedesId: text('supersedes_id').$type<DecisionId>(),
    sourceId: text('source_id')
      .$type<SourceId>()
      .notNull()
      .references(() => sources.id),
    /**
     * A withdrawn decision is a tombstone: the row stays, search and the context pack skip it.
     * `withdrawDecision` writes all three together and refuses an empty reason; no CHECK enforces it,
     * since adding one rebuilds the table and drops its full-text triggers.
     */
    withdrawnAt: text('withdrawn_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawnReason: text('withdrawn_reason'),
    /** Where the withdrawal came from, when the write named a source. */
    withdrawnSourceId: text('withdrawn_source_id')
      .$type<SourceId>()
      .references(() => sources.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // Every read derives state by looking up a successor through supersedes_id.
  (t) => [index('decisions_supersedes_idx').on(t.supersedesId)],
);

/**
 * Spec §4 `principles`. A row's state (current, superseded, …) is derived on read, never stored.
 * Like `decisions`, the withdrawn columns carry no CHECK: adding one rebuilds the table and drops
 * its full-text triggers, so the code that writes them enforces the reason.
 */
export const principles = sqliteTable(
  'principles',
  {
    id: text('id').$type<PrincipleId>().primaryKey(),
    /** Null for a `you` principle, which applies in every project. */
    projectId: text('project_id')
      .$type<ProjectId>()
      .references(() => projects.id),
    scope: text('scope').$type<KnowledgeScope>().notNull(),
    area: text('area'),
    /** What it applies to inside its scope: parts of the repository, kinds of work, stages. */
    tags: tags(),
    tagsCheckedAt: tagsCheckedAt(),
    statement: text('statement').notNull(),
    /** Why the rule holds; shown beside the statement, not searched. */
    rationale: text('rationale'),
    kind: text('kind').$type<PrincipleKind>().notNull(),
    topicKey: text('topic_key').notNull(),
    status: text('status').$type<PrincipleStatus>().notNull(),
    supersedesId: text('supersedes_id').$type<PrincipleId>(),
    sourceId: text('source_id')
      .$type<SourceId>()
      .notNull()
      .references(() => sources.id),
    sourceQuote: text('source_quote'),
    speaker: text('speaker'),
    confirmedBy: text('confirmed_by'),
    confirmedAt: text('confirmed_at'),
    /** Where the confirmation came from, when the write named a source; `source_id` is the proposal's own. */
    confirmedSourceId: text('confirmed_source_id')
      .$type<SourceId>()
      .references(() => sources.id),
    retiredAt: text('retired_at'),
    retiredBy: text('retired_by'),
    retiredReason: text('retired_reason'),
    retiredSourceId: text('retired_source_id')
      .$type<SourceId>()
      .references(() => sources.id),
    withdrawnAt: text('withdrawn_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawnReason: text('withdrawn_reason'),
    withdrawnSourceId: text('withdrawn_source_id')
      .$type<SourceId>()
      .references(() => sources.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('principles_topic_idx').on(t.topicKey, t.scope, t.projectId, t.area),
    // Every read derives state by looking up a successor through supersedes_id.
    index('principles_supersedes_idx').on(t.supersedesId),
  ],
);

export const deviations = sqliteTable('deviations', {
  id: text('id').$type<DeviationId>().primaryKey(),
  projectId: text('project_id')
    .$type<ProjectId>()
    .notNull()
    .references(() => projects.id),
  workstreamId: text('workstream_id').$type<WorkstreamId>(),
  cause: text('cause').notNull(),
  severity: text('severity').$type<Severity>().notNull(),
  signedReason: text('signed_reason').notNull(),
  resolution: text('resolution'),
  sourceId: text('source_id')
    .$type<SourceId>()
    .notNull()
    .references(() => sources.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const events = sqliteTable(
  'events',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    type: text('type').$type<EventType>().notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    data: text('data', { mode: 'json' }).$type<Record<string, Json>>().notNull(),
    at: text('at').notNull(),
  },
  (t) => [
    // Per-entity lookups of the log (Factory's Metrics, lane times) filter on all three, in this order.
    index('events_entity_idx').on(t.entityType, t.entityId, t.type),
    // Notices read across the whole log (Activity, rule stats) walk this one newest first. It is
    // partial so a reader of any other type can never move onto it. Its WHERE is the same term as
    // `isPostedNotice` in `store/activity.ts`, a literal rather than a bound value.
    index('events_notice_idx')
      .on(t.type, t.seq)
      .where(sql`${t.type} = ${sql.raw(`'${EventType.NoticePosted}'`)}`),
    // A project's passing gate runs (`passingGateDurations`) walk this one newest first. Partial for
    // the same reason as `events_notice_idx`, and its WHERE is the literal `isFinishedGate` in
    // `store/gate-history.ts`.
    index('events_gate_finished_idx')
      .on(t.seq)
      .where(sql`${t.type} = ${sql.raw(`'${EventType.GateFinished}'`)}`),
  ],
);

/** The builder's verdict on one repo MCP server config, per project. A changed config has a new hash and no verdict. */
export const mcpServerApprovals = sqliteTable(
  'mcp_server_approvals',
  {
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    serverName: text('server_name').notNull(),
    configHash: text('config_hash').notNull(),
    verdict: text('verdict').$type<McpVerdict>().notNull(),
    variables: text('variables', { mode: 'json' }).$type<string[]>().notNull(),
    hosts: text('hosts', { mode: 'json' }).$type<string[]>().notNull().default([]),
    sourceInboxId: text('source_inbox_id').$type<InboxItemId>(),
    /** A later answer for the same config replaces the verdict, so this is when it last changed. */
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.serverName, t.configHash] })],
);

export const personas = sqliteTable('personas', {
  id: text('id').$type<PersonaId>().primaryKey(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').$type<StepRole>().notNull(),
  tools: text('tools').$type<ToolAccess>().notNull(),
  instructions: text('instructions').notNull(),
  skills: text('skills', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const people = sqliteTable('people', {
  id: text('id').$type<PersonId>().primaryKey(),
  handle: text('handle').notNull().unique(),
  name: text('name').notNull(),
  isBuilder: integer('is_builder', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const teamMembers = sqliteTable(
  'team_members',
  {
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    personId: text('person_id')
      .$type<PersonId>()
      .notNull()
      .references(() => people.id),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.personId] })],
);

export const routingRules = sqliteTable(
  'routing_rules',
  {
    id: text('id').$type<RoutingRuleId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    /** Null on a topic route, which names `topic` instead. */
    category: text('category').$type<QuestionCategory>(),
    area: text('area'),
    goalId: text('goal_id')
      .$type<GoalId>()
      .references(() => goals.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    topic: text('topic'),
    personId: text('person_id')
      .$type<PersonId>()
      .notNull()
      .references(() => people.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('routing_rules_project_idx').on(t.projectId),
    check(
      'routing_rules_scope',
      sql`(${t.category} IS NULL) <> (${t.topic} IS NULL)
        AND (${t.goalId} IS NULL OR ${t.taskId} IS NULL)
        AND (${t.topic} IS NULL OR (${t.goalId} IS NULL AND ${t.taskId} IS NULL AND ${t.area} IS NULL))
        AND (${t.taskId} IS NULL OR ${t.area} IS NULL)`,
    ),
  ],
);

/** How to reach a person in Slack, one row per person and workspace (stakeholder questions spec §5). */
export const personContacts = sqliteTable(
  'person_contacts',
  {
    id: text('id').$type<PersonContactId>().primaryKey(),
    personId: text('person_id')
      .$type<PersonId>()
      .notNull()
      .references(() => people.id),
    teamId: text('team_id').notNull(),
    userId: text('user_id').notNull(),
    dmChannelId: text('dm_channel_id'),
    sendMode: text('send_mode').$type<SendMode>().notNull(),
    /** New questions a day; null is no limit. */
    dailyLimit: integer('daily_limit'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('person_contacts_person_team').on(t.personId, t.teamId)],
);

/** One question card's conversation in Slack: its draft, its message, and what came back. */
export const stakeholderSends = sqliteTable(
  'stakeholder_sends',
  {
    id: text('id').$type<StakeholderSendId>().primaryKey(),
    inboxItemId: text('inbox_item_id')
      .$type<InboxItemId>()
      .notNull()
      .references(() => inboxItems.id),
    /** The workspace the send was drafted in; null only on a send migrated without one. */
    teamId: text('team_id'),
    state: text('state').$type<SendState>().notNull(),
    text: text('text').notNull(),
    hits: text('hits', { mode: 'json' }).$type<OutboundHit[]>().notNull(),
    /** Set when the builder released a hold, so its thread's follow-ups skip review. */
    reviewed: integer('reviewed', { mode: 'boolean' }).notNull().default(false),
    // 'first_send' is only on rows from before that hold was removed; they read as 'review'.
    heldBy: text('held_by').$type<'review' | 'first_send' | 'limit' | 'scan' | 'slack_off'>(),
    textSha256: text('text_sha256'),
    channelId: text('channel_id'),
    threadTs: text('thread_ts'),
    messageTs: text('message_ts'),
    permalink: text('permalink'),
    /** Whether this send opened a thread of its own, which is what the daily limit counts. */
    newThread: integer('new_thread', { mode: 'boolean' }).notNull().default(false),
    startedAt: text('started_at'),
    sentAt: text('sent_at'),
    lastReadTs: text('last_read_ts'),
    waitStartedAt: text('wait_started_at'),
    remindedAt: text('reminded_at'),
    returnedAt: text('returned_at'),
    returnedReason: text('returned_reason').$type<'timer' | 'disagreed' | 'asked'>(),
    /** The newest reply `ts` already sorted as a question or chatter; the sorting cursor, apart from `lastReadTs`. */
    handledThroughTs: text('handled_through_ts'),
    /** Automated answers posted on this send. */
    autoAnswers: integer('auto_answers').notNull().default(0),
    /** The question waiting on the builder. */
    asked: text('asked', { mode: 'json' }).$type<AskedQuestion>(),
    settledThroughTs: text('settled_through_ts'),
    askedWhichWayAt: text('asked_which_way_at'),
    askedWhichWayTs: text('asked_which_way_ts'),
    approvalSeenAt: text('approval_seen_at'),
    approvalBy: text('approval_by').$type<PersonId>(),
    loneReplyPendingSince: text('lone_reply_pending_since'),
    proposal: text('proposal', { mode: 'json' }).$type<{
      choice: string;
      confidence: number;
      ts: string | null;
    }>(),
    /** The channel, thread, question and cursor a moved question left behind. */
    movedFrom: text('moved_from', { mode: 'json' }).$type<{
      channelId: string;
      threadTs: string;
      /** The `ts` of the question's own message there, where its part of the thread begins. */
      messageTs: string;
      lastReadTs: string | null;
    }>(),
    reply: text('reply', { mode: 'json' }).$type<{ text: string; userId: string; ts: string }>(),
    replyVia: text('reply_via').$type<'thread' | 'top_level'>(),
    readAs: text('read_as').$type<'option' | 'own_words' | 'approved'>(),
    answeredBy: text('answered_by').$type<PersonId>(),
    answeredAt: text('answered_at'),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('stakeholder_sends_state_idx').on(t.state),
    index('stakeholder_sends_card_idx').on(t.inboxItemId),
    // A card has one live send; after a Take Back or a failure it may get a new one.
    uniqueIndex('stakeholder_sends_live_card')
      .on(t.inboxItemId)
      .where(sql`${t.state} IN ('draft', 'sending', 'sent')`),
  ],
);

/** Who a send went to, and who joined its conversation. */
export const stakeholderSendPeople = sqliteTable(
  'stakeholder_send_people',
  {
    sendId: text('send_id')
      .$type<StakeholderSendId>()
      .notNull()
      .references(() => stakeholderSends.id),
    userId: text('user_id').notNull(),
    personId: text('person_id')
      .$type<PersonId>()
      .references(() => people.id),
    name: text('name').notNull(),
    recipient: integer('recipient', { mode: 'boolean' }).notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.sendId, t.userId] })],
);

/** What the Linear reporter owes or has written on a task's issue, one row per event; the queue and its record. */
export const linearPosts = sqliteTable(
  'linear_posts',
  {
    id: text('id').$type<LinearPostId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    event: text('event').$type<LinearEventKind>().notNull(),
    /** Names the moment, so the same event twice writes one row. */
    dedupeKey: text('dedupe_key').notNull(),
    attempt: integer('attempt').notNull(),
    detail: text('detail', { mode: 'json' }).$type<Record<string, Json>>().notNull(),
    state: text('state').$type<LinearPostState>().notNull(),
    tries: integer('tries').notNull().default(0),
    dueAt: text('due_at'),
    lastError: text('last_error'),
    withheldPattern: text('withheld_pattern'),
    sessionId: text('session_id')
      .$type<SessionId>()
      .references(() => sessions.id),
    commentIds: text('comment_ids', { mode: 'json' }).$type<string[]>().notNull(),
    statusSet: text('status_set'),
    attachmentUrl: text('attachment_url'),
    dismissedAt: text('dismissed_at'),
    createdAt: createdAt(),
    recordedAt: text('recorded_at'),
  },
  (t) => [
    uniqueIndex('linear_posts_dedupe_unique').on(t.taskId, t.dedupeKey),
    index('linear_posts_state_due_idx').on(t.state, t.dueAt),
  ],
);

export const modelProfiles = sqliteTable(
  'model_profiles',
  {
    id: text('id').$type<ModelProfileId>().primaryKey(),
    provider: text('provider').$type<Provider>().notNull(),
    model: text('model').notNull(),
    effort: text('effort').$type<Effort>().notNull(),
    aaSlug: text('aa_slug'),
    intelligence: real('intelligence'),
    costPerTaskUsd: real('cost_per_task_usd'),
    outputTokensPerSecond: real('output_tokens_per_second'),
    source: text('source').$type<ProfileSource>().notNull(),
    indexVersion: text('index_version'),
    measuredAt: text('measured_at'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    maker: text('maker'),
    family: text('family'),
    tier: text('tier').$type<ModelTier>(),
    status: text('status').$type<ModelStatus>(),
    inputPrice: real('input_price'),
    outputPrice: real('output_price'),
    releaseDate: text('release_date'),
    stepsRun: integer('steps_run').notNull().default(0),
    firstPassSteps: integer('first_pass_steps').notNull().default(0),
    escalations: integer('escalations').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('model_profiles_key_idx').on(t.provider, t.model, t.effort)],
);

/** The models one account can run, as it reports them. Each refresh replaces the account's rows, so a model it stops listing disappears. */
export const accountModels = sqliteTable(
  'account_models',
  {
    accountId: text('account_id')
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id),
    model: text('model').notNull(),
    family: text('family'),
    launchId: text('launch_id').notNull(),
    efforts: text('efforts', { mode: 'json' }).$type<Effort[]>().notNull(),
    unusable: integer('unusable', { mode: 'boolean' }).notNull().default(false),
    // When a mark that came from an error's wording alone stops counting; null for a final mark (or none).
    wordingMarkEndsAt: text('wording_mark_ends_at'),
    inputPrice: real('input_price'),
    outputPrice: real('output_price'),
    lastSeenAt: text('last_seen_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.model] })],
);

/** A kind of work: its minimum rigor, safety switches, extra steps and per-role overrides. Global. */
export const kinds = sqliteTable('kinds', {
  id: text('id').$type<KindId>().primaryKey(),
  key: text('key').notNull().unique(),
  label: text('label').notNull(),
  description: text('description').notNull().default(''),
  minimumRigor: text('minimum_rigor').$type<Rigor>(),
  alwaysReviewed: integer('always_reviewed', { mode: 'boolean' }).notNull().default(false),
  ownCopy: integer('own_copy', { mode: 'boolean' }).notNull().default(false),
  toInbox: integer('to_inbox', { mode: 'boolean' }).notNull().default(false),
  addsSteps: text('adds_steps', { mode: 'json' })
    .$type<StepRole[]>()
    .notNull()
    .default(sql`'[]'`),
  overrides: text('overrides', { mode: 'json' })
    .$type<Partial<Record<StepRole, CellSetting>>>()
    .notNull()
    .default(sql`'{}'`),
  impliedBy: text('implied_by', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  skills: text('skills', { mode: 'json' })
    .$type<KindSkill[]>()
    .notNull()
    .default(sql`'[]'`),
  position: integer('position').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * A rigor's steps and process, as one scope overrides 10db's default: one row per rigor and project, and one
 * per rigor with none. A null field leaves it to the scope above.
 */
export const playbookRows = sqliteTable(
  'playbook_rows',
  {
    rigor: text('rigor').$type<Rigor>().notNull(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .references(() => projects.id),
    steps: text('steps', { mode: 'json' }).$type<StepRole[]>(),
    reviewRounds: integer('review_rounds'),
    fixBy: text('fix_by').$type<FixBy>(),
    approvesPlan: integer('approves_plan', { mode: 'boolean' }),
    plansInBuild: integer('plans_in_build', { mode: 'boolean' }),
    ships: text('ships').$type<Ships>(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('playbook_rows_project_idx')
      .on(t.rigor, t.projectId)
      .where(sql`${t.projectId} is not null`),
    uniqueIndex('playbook_rows_global_idx')
      .on(t.rigor)
      .where(sql`${t.projectId} is null`),
  ],
);

/** Who runs a step at a rigor, as one scope overrides 10db's default; a null field leaves it to the scope above. */
export const playbookCells = sqliteTable(
  'playbook_cells',
  {
    rigor: text('rigor').$type<Rigor>().notNull(),
    role: text('role').$type<StepRole>().notNull(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .references(() => projects.id),
    personaId: text('persona_id')
      .$type<PersonaId>()
      .references(() => personas.id),
    model: text('model', { mode: 'json' }).$type<ModelSetting>(),
    effort: text('effort').$type<Effort>(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('playbook_cells_project_idx')
      .on(t.rigor, t.role, t.projectId)
      .where(sql`${t.projectId} is not null`),
    uniqueIndex('playbook_cells_global_idx')
      .on(t.rigor, t.role)
      .where(sql`${t.projectId} is null`),
  ],
);

/** Artificial Analysis's free model list, kept only on this machine (AA's terms forbid sharing it); keyed by AA's slug. */
export const aaModels = sqliteTable('aa_models', {
  slug: text('slug').primaryKey(),
  data: text('data', { mode: 'json' }).$type<AaModelDto>().notNull(),
  updatedAt: text('updated_at').notNull(),
});

/**
 * What OpenRouter measures, kept only on this machine and read with the builder's own key: Artificial Analysis's
 * scores as OpenRouter relays them, OpenRouter's own benchmark results, and each provider's p50 speed.
 * `key` is the benchmark name for `score_openrouter`, the provider for `speed` and `''` for `score_aa`.
 */
export const openrouterMeasures = sqliteTable(
  'openrouter_measures',
  {
    id: text('id').notNull(),
    kind: text('kind').$type<OpenRouterMeasureKind>().notNull(),
    key: text('key').notNull(),
    intelligence: real('intelligence'),
    coding: real('coding'),
    agentic: real('agentic'),
    accuracy: real('accuracy'),
    costPerTaskUsd: real('cost_per_task_usd'),
    tokensPerSecond: real('tokens_per_second'),
    latencyMs: real('latency_ms'),
    measuredAt: text('measured_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.id, t.kind, t.key] })],
);

/** An outcome 10db pursues across many tasks (goals spec §4). Phase 1 writes only `draft`. */
export const goals = sqliteTable(
  'goals',
  {
    id: text('id').$type<GoalId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    objective: text('objective').notNull(),
    caresMost: text('cares_most'),
    /** The notes below the brief's front matter. */
    description: text('description').notNull().default(''),
    ownerId: text('owner_id')
      .$type<PersonId>()
      .notNull()
      .references(() => people.id),
    state: text('state').$type<GoalState>().notNull().default('draft'),
    /** Tokens and dollars; null means no spend check (§6). */
    budget: text('budget', { mode: 'json' }).$type<GoalBudget>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('goals_project_idx').on(t.projectId)],
);

/** A goal's criteria in brief order (goals spec §5). Phase 1 writes them `unproven`. */
export const goalCriteria = sqliteTable(
  'goal_criteria',
  {
    id: text('id').$type<GoalCriterionId>().primaryKey(),
    goalId: text('goal_id')
      .$type<GoalId>()
      .notNull()
      .references(() => goals.id),
    position: integer('position').notNull(),
    text: text('text').notNull(),
    check: text('check').$type<CriterionCheck>().notNull(),
    /** The task a `task` or `merged` criterion names. */
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    /** A `command` criterion's own command; null means the project's gate command. */
    command: text('command'),
    commandApproved: integer('command_approved', { mode: 'boolean' }).notNull().default(false),
    /** Who accepts an `accept` criterion; null means the owner. */
    personId: text('person_id')
      .$type<PersonId>()
      .references(() => people.id),
    state: text('state').$type<CriterionState>().notNull().default('unproven'),
    /** Evidence ids, pull request URLs or file paths. */
    proof: text('proof', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    provenAt: text('proven_at'),
    /** The person who ticked it, or `daemon`. */
    provenBy: text('proven_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('goal_criteria_position_idx').on(t.goalId, t.position)],
);

/** When each person last opened each goal in Factory: the digest's window (goals spec §8). */
export const goalViews = sqliteTable(
  'goal_views',
  {
    goalId: text('goal_id')
      .$type<GoalId>()
      .notNull()
      .references(() => goals.id),
    personId: text('person_id')
      .$type<PersonId>()
      .notNull()
      .references(() => people.id),
    openedAt: text('opened_at').notNull(),
    /** Where the current visit's Δ window starts: the mark before the visit began; null for a first visit. */
    visitSince: text('visit_since'),
    /** When the current visit began, which bounds its length; null for a row from before the column. */
    visitStartedAt: text('visit_started_at'),
  },
  (t) => [primaryKey({ columns: [t.goalId, t.personId] })],
);

/**
 * Every question 10db asked a fast model through OpenRouter, and what came of it. `state` and
 * `question` are the text 10db built (task text and a capped diff), never a secret. The outcome is
 * written when the call is logged and may be replaced once by the decision that acted on the answer.
 */
export const judgeCalls = sqliteTable(
  'judge_calls',
  {
    id: text('id').$type<JudgeCallId>().primaryKey(),
    decision: text('decision').$type<JudgeDecision>().notNull(),
    model: text('model').notNull(),
    state: text('state').notNull(),
    question: text('question').notNull(),
    answer: text('answer'),
    confidence: real('confidence'),
    /** Each yes/no question's probability of yes, by question id; null for a choice. */
    probabilities: text('probabilities', { mode: 'json' }).$type<
      Readonly<Record<string, number>>
    >(),
    outcome: text('outcome').$type<JudgeOutcome>().notNull(),
    latencyMs: integer('latency_ms'),
    /** How many tries the call took; an unattended call that timed out once is tried again. */
    attempts: integer('attempts').notNull().default(1),
    costUsd: real('cost_usd'),
    workstreamId: text('workstream_id').$type<WorkstreamId>(),
    taskId: text('task_id').$type<TaskId>(),
    /** The precedent that allowed the call; set only on a reading by precedent. No foreign key: the log outlives it. */
    precedentId: text('precedent_id').$type<TrustPrecedentId>(),
    /** The program the shell call runs (`trust/program-key.ts`); null for a call with no key. */
    programKey: text('program_key'),
    /**
     * The question as it was asked, so another model can be asked it again; null for a decision no replay
     * scores, and once the call's input is cleared.
     */
    asked: text('asked', { mode: 'json' }).$type<ReplayQuestion>(),
    /** The Inbox item the question was about, so what the builder did with it is found; null when none. */
    subject: text('subject').$type<InboxItemId>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('judge_calls_created_idx').on(t.createdAt),
    index('judge_calls_precedent_idx')
      .on(t.precedentId, t.createdAt)
      .where(sql`precedent_id IS NOT NULL`),
  ],
);

/** How a model did on one decision's logged calls in the builder's latest replay of it. */
export const judgeReplays = sqliteTable(
  'judge_replays',
  {
    decision: text('decision').$type<ReplayDecision>().notNull(),
    model: text('model').notNull(),
    name: text('name').notNull(),
    ranAt: text('ran_at').notNull(),
    sent: integer('sent').notNull(),
    answered: integer('answered').notNull(),
    scored: integer('scored').notNull(),
    agreed: integer('agreed').notNull(),
    /** What the answered calls that reported a cost cost together, and how many reported one. */
    costUsd: real('cost_usd').notNull(),
    costed: integer('costed').notNull(),
    /** The answered calls' waits together. */
    latencyMs: integer('latency_ms').notNull(),
  },
  (t) => [primaryKey({ columns: [t.decision, t.model] })],
);

// --- Shape (~/Agents/notes/10db/specs/2026-11-02-10db-brainstorm-chat-design.md §13) ----------------

/** A Shape conversation: a structured brainstorm that turns talk into goals, tasks and records. */
export const shapes = sqliteTable(
  'shapes',
  {
    id: text('id').$type<ShapeId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    state: text('state').$type<ShapeState>().notNull(),
    origin: text('origin').$type<ShapeOrigin>().notNull(),
    /** The last reconciled round; 0 before the first proposal. */
    round: integer('round').notNull().default(0),
    /** The bundle id an imported Plan came from; importing it again into the project updates this Plan. */
    bundleId: text('bundle_id'),
    bundleOrigin: text('bundle_origin', { mode: 'json' }).$type<BundleOrigin>(),
    importedAt: text('imported_at'),
    /** The session the plan lives in; one plan per chat. */
    chatId: text('chat_id')
      .$type<ChatId>()
      .notNull()
      .references((): AnySQLiteColumn => chats.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('shapes_project_idx').on(t.projectId),
    uniqueIndex('shapes_chat_unique').on(t.chatId),
    uniqueIndex('shapes_bundle_unique')
      .on(t.projectId, t.bundleId)
      .where(sql`${t.bundleId} IS NOT NULL`),
  ],
);

/** Per task key: the content hash a round last wrote and the fields it changed (§6 Rows). */
export interface ShapeTaskMark {
  readonly hash: string;
  readonly changedFields: readonly string[];
}

/**
 * An Accept of a plan (spec §5): which proposals it accepted and which landing groups it made, so
 * Undo Accept takes back exactly what it wrote.
 */
export const shapeAccepts = sqliteTable(
  'shape_accepts',
  {
    id: text('id').$type<ShapeAcceptId>().primaryKey(),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    undoneAt: text('undone_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('shape_accepts_shape_idx').on(t.shapeId)],
);

/**
 * Shape's own proposals (§6 Rows), apart from `proposals`, which agents' `propose` tool writes.
 * One row per key in a conversation: a superseded or rejected key keeps its row as a tombstone.
 */
export const shapeProposals = sqliteTable(
  'shape_proposals',
  {
    id: text('id').$type<ShapeProposalId>().primaryKey(),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    key: text('key').notNull(),
    kind: text('kind').$type<ShapeProposalKind>().notNull(),
    state: text('state').$type<ShapeProposalState>().notNull(),
    /** The round that last created or changed it; a round that restates it unchanged leaves this alone. */
    round: integer('round').notNull(),
    /** The round that created it (or brought it back after a drop); `round` equal to it means "new". */
    createdRound: integer('created_round').notNull().default(0),
    /** The fields the builder pinned; `*` pins the row as a whole (Restore). */
    pinned: text('pinned', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    /** The kind's body, parsed with `ShapeProposalBody[kind]` on read. */
    body: text('body', { mode: 'json' }).$type<Json>().notNull(),
    taskHashes: text('task_hashes', { mode: 'json' })
      .$type<Record<string, ShapeTaskMark>>()
      .notNull()
      .default(sql`'{}'`),
    sourceMessageIds: text('source_message_ids', { mode: 'json' })
      .$type<ConversationItemId[]>()
      .notNull()
      .default(sql`'[]'`),
    /**
     * The Accept that accepted it. Meaningful only on a row whose state is accepted: every path that
     * makes a row pending again clears it, and readers filter by state. Null for a row accepted
     * before Accepts were recorded.
     */
    acceptId: text('accept_id')
      .$type<ShapeAcceptId>()
      .references((): AnySQLiteColumn => shapeAccepts.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('shape_proposals_key_unique').on(t.shapeId, t.key)],
);

/**
 * A conversation (sessions spec §9.1): a chat's, a Plan's or a task's transcript, and what its next
 * session resumes. One per owner.
 */
export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').$type<ConversationId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    ownerKind: text('owner_kind').$type<ConversationOwnerKind>().notNull(),
    /** A TaskId or ChatId, by `owner_kind`. */
    ownerId: text('owner_id').notNull(),
    profile: text('profile').$type<ConversationProfile>().notNull(),
    accountId: text('account_id')
      .$type<AccountId>()
      .notNull()
      .references(() => accounts.id),
    /** The model the builder chose; null runs it on its role's. */
    model: text('model'),
    /** The effort the builder chose for a chat; null runs the model's own default. */
    effort: text('effort').$type<Effort>(),
    /** The agent session the next one resumes; null before the first turn. */
    providerSessionId: text('provider_session_id'),
    /** §6.7; null for a task, whose state is the runner's. */
    state: text('state').$type<ConversationState>(),
    contextPct: real('context_pct'),
    /**
     * The window, in tokens, of the last reading, where its session was opened with the raised one; null where it was
     * not. `context_pct` is a share of this window then, and the agent session is resumed with it.
     */
    raisedWindow: integer('raised_window'),
    /** The slash commands the agent last listed, so a cold conversation still offers them; null before any. */
    commands: text('commands', { mode: 'json' }).$type<
      { name: string; description: string; argumentHint: string | null }[]
    >(),
    /** The `seq` the next item takes. */
    nextSeq: integer('next_seq').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('conversations_owner_unique').on(t.ownerKind, t.ownerId),
    index('conversations_project_idx').on(t.projectId),
  ],
);

/** A conversation's transcript, in `seq` order, never by id: a migrated row keeps its older id. */
export const conversationItems = sqliteTable(
  'conversation_items',
  {
    id: text('id').$type<ConversationItemId>().primaryKey(),
    conversationId: text('conversation_id')
      .$type<ConversationId>()
      .notNull()
      .references(() => conversations.id),
    seq: integer('seq').notNull(),
    author: text('author').$type<ConversationItemAuthor>().notNull(),
    kind: text('kind').$type<ConversationItemKind>().notNull(),
    /** Parsed with `ConversationItemBody[kind]` on read. */
    body: text('body', { mode: 'json' }).$type<Json>().notNull(),
    /** The pass turn a task's item started or answers; null outside a pass's turns. */
    turnId: text('turn_id')
      .$type<PassTurnId>()
      .references((): AnySQLiteColumn => passTurns.id),
    /** Whether the item was cut short by a stop or a crash. */
    partial: integer('partial', { mode: 'boolean' }).notNull().default(false),
    /** When it was handed to the session; that alone proves nothing reached a turn. */
    pushedAt: text('pushed_at'),
    /** Every client uuid a push of it went under, oldest first. */
    pushUuids: text('push_uuids', { mode: 'json' }).$type<string[]>().notNull().default([]),
    /** When a turn took it in; a message pushed and not delivered is sent again. */
    deliveredAt: text('delivered_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('conversation_items_seq_unique').on(t.conversationId, t.seq),
    // Boot reads every second opinion across all conversations through this one, oldest first. It is
    // partial so a reader of any other kind can never move onto it. Its WHERE is the same term as
    // `isSecondOpinionItem` in `store/conversation-items.ts`, a literal rather than a bound value.
    index('conversation_items_second_opinion_idx')
      .on(t.createdAt, t.seq)
      .where(sql`${t.kind} = ${sql.raw(`'${ConversationItemKind.SecondOpinion}'`)}`),
  ],
);

/** A file in a conversation: one the builder dropped into Plan, or a picture pasted with a message. */
export const conversationFiles = sqliteTable(
  'conversation_files',
  {
    id: text('id').$type<ConversationFileId>().primaryKey(),
    conversationId: text('conversation_id')
      .$type<ConversationId>()
      .notNull()
      .references(() => conversations.id),
    /** The message it came with; null for a Plan file, which belongs to the conversation. */
    itemId: text('item_id')
      .$type<ConversationItemId>()
      .references(() => conversationItems.id),
    name: text('name').notNull(),
    mediaType: text('media_type').notNull(),
    size: integer('size').notNull(),
    /** Null for a file copied from Plan, which never hashed its files. */
    sha256: text('sha256'),
    /** Where the daemon copied it, under the data directory. */
    storedPath: text('stored_path').notNull(),
    /** Whether the live session's history holds it as an image block. */
    inlineSent: integer('inline_sent', { mode: 'boolean' }).notNull().default(false),
    /** When a turn first carried it to the agent; null until then, so a restart still tells it. */
    toldAt: text('told_at'),
    /** When a notice first told the builder the agent can't read this image; null until then. */
    unreadableToldAt: text('unreadable_told_at'),
    createdAt: createdAt(),
  },
  (t) => [index('conversation_files_conversation_idx').on(t.conversationId, t.createdAt, t.id)],
);

/**
 * A file attached to a task, kept by its hash in the task's files directory and placed read-only in each of
 * its lanes' copies. A task holds one file per hash and one per name.
 */
export const taskAttachments = sqliteTable(
  'task_attachments',
  {
    id: text('id').$type<TaskAttachmentId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    name: text('name').notNull(),
    mediaType: text('media_type').$type<TaskAttachmentKind>().notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    /** Where the daemon keeps it, under the data directory. */
    storedPath: text('stored_path').notNull(),
    /** One line saying what it is, for the brief. */
    description: text('description').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('task_attachments_task_sha_idx').on(t.taskId, t.sha256),
    uniqueIndex('task_attachments_task_name_idx').on(t.taskId, t.name),
  ],
);

/**
 * A file or folder linked to a task: only its path is kept, never a copy, and every session on the task
 * reads what is there then. A task names a path once.
 */
export const taskLinks = sqliteTable(
  'task_links',
  {
    id: text('id').$type<TaskLinkId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    /** The absolute path, as written when it was linked. */
    path: text('path').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('task_links_task_path_idx').on(t.taskId, t.path)],
);

/** A chat (sessions spec §7.1): a tab of its own over a conversation, until Do it hands it to a task. */
export const chats = sqliteTable(
  'chats',
  {
    id: text('id').$type<ChatId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    conversationId: text('conversation_id')
      .$type<ConversationId>()
      .notNull()
      .references(() => conversations.id),
    /** Null until the agent or the builder names the chat. */
    title: text('title'),
    titleSource: text('title_source').$type<'agent' | 'builder'>(),
    mode: text('mode').$type<'explore' | 'hands_on'>().notNull(),
    /** The task Do it in a separate copy made, and its pass. */
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    passId: text('pass_id')
      .$type<PassId>()
      .references((): AnySQLiteColumn => passes.id),
    /** Null when the tab is closed. */
    tabPosition: integer('tab_position'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** When the builder last sent or the agent last ended a turn; null until the first message. */
    lastActivityAt: text('last_activity_at'),
    archivedAt: text('archived_at'),
    /** Null while the session only reads; otherwise where its work happens (`WorkPlace`). */
    workPlace: text('work_place').$type<WorkPlace>(),
    /** The worktree a branch session works in, named before the worktree exists. */
    worktreePath: text('worktree_path'),
    branch: text('branch'),
    /** The commit the branch was cut from; the base of the session's changes. */
    baseHead: text('base_head'),
    /** When a refused first change last asked the builder where to work. */
    workAskedAt: text('work_asked_at'),
    /** Whether the builder turned Full access on: the chat runs as Claude Code does in a terminal, outside the sandbox. */
    fullAccess: integer('full_access', { mode: 'boolean' }).notNull().default(false),
    /** How much of its context the chat uses before it continues in a fresh session. */
    contextLimit: text('context_limit').$type<ChatContextLimit>().notNull().default('standard'),
    /** The session this one is nested in; null for one that stands on its own. */
    parentChatId: text('parent_chat_id')
      .$type<ChatId>()
      .references((): AnySQLiteColumn => chats.id),
    /** What it starts with of its parent (`NestedKnows`); null without one. */
    parentKnows: text('parent_knows').$type<NestedKnows>(),
    /** The last of the parent's items its first start was given; null until then, and where it knows nothing. */
    parentSeq: integer('parent_seq'),
    /** The task it was started to ask about, from that task's drawer; null for any other chat. */
    aboutTaskId: text('about_task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    /** The Inbox card it was started to ask about, from under that card; null for any other chat. */
    aboutCardId: text('about_card_id')
      .$type<InboxItemId>()
      .references(() => inboxItems.id),
  },
  (t) => [
    index('chats_project_idx').on(t.projectId),
    index('chats_parent_idx').on(t.parentChatId),
    index('chats_about_task_idx').on(t.aboutTaskId),
    index('chats_about_card_idx').on(t.aboutCardId),
    uniqueIndex('chats_conversation_unique').on(t.conversationId),
    uniqueIndex('chats_worktree_path_unique')
      .on(t.worktreePath)
      .where(sql`worktree_path IS NOT NULL`),
  ],
);

/** The tasks a chat filed: what `edit_task`'s scope, Recent's count and a row's Undo read. */
export const chatTasks = sqliteTable(
  'chat_tasks',
  {
    chatId: text('chat_id')
      .$type<ChatId>()
      .notNull()
      .references(() => chats.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.taskId] }), index('chat_tasks_task_idx').on(t.taskId)],
);

/**
 * What Convert made from a proposal: one created goal, task or decision per row. `key` is the
 * proposal's own key, or the task key inside a goal, so a later Convert resolves it to its task.
 */
export const shapeLinks = sqliteTable(
  'shape_links',
  {
    id: text('id').$type<ShapeLinkId>().primaryKey(),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    proposalId: text('proposal_id')
      .$type<ShapeProposalId>()
      .notNull()
      .references(() => shapeProposals.id),
    key: text('key').notNull(),
    goalId: text('goal_id')
      .$type<GoalId>()
      .references(() => goals.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    decisionId: text('decision_id')
      .$type<DecisionId>()
      .references(() => decisions.id),
    principleId: text('principle_id')
      .$type<PrincipleId>()
      .references(() => principles.id),
    questionId: text('question_id')
      .$type<ShapeQuestionId>()
      .references(() => shapeQuestions.id),
    /** When a turn told Claude this task finished outside its size; null until then. */
    sizeToldAt: text('size_told_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('shape_links_shape_key_idx').on(t.shapeId, t.key),
    index('shape_links_task_idx').on(t.taskId),
    check(
      'shape_links_one_target',
      sql`(${t.goalId} IS NOT NULL) + (${t.taskId} IS NOT NULL) + (${t.decisionId} IS NOT NULL) + (${t.principleId} IS NOT NULL) + (${t.questionId} IS NOT NULL) = 1`,
    ),
  ],
);

/**
 * A question a conversation's plan holds for a role or a person (Shape spec §13), stored when Convert
 * writes it and linked to the goal or task it belongs to. Nothing is sent: goals phase 3 sends them.
 */
export const shapeQuestions = sqliteTable(
  'shape_questions',
  {
    id: text('id').$type<ShapeQuestionId>().primaryKey(),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    proposalId: text('proposal_id')
      .$type<ShapeProposalId>()
      .notNull()
      .references(() => shapeProposals.id),
    key: text('key').notNull(),
    text: text('text').notNull(),
    /** The role or person the question is for. */
    forWho: text('for_who').notNull(),
    sourceMessageIds: text('source_message_ids', { mode: 'json' })
      .$type<ConversationItemId[]>()
      .notNull()
      .default(sql`'[]'`),
    goalId: text('goal_id')
      .$type<GoalId>()
      .references(() => goals.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    createdAt: createdAt(),
  },
  (t) => [index('shape_questions_shape_idx').on(t.shapeId, t.key)],
);

/**
 * A reviewer's finding, or a question the rehearsal's implementer would have to ask (Shape spec §7).
 * `task_key` names the task a rehearsal read; `task_hash` is the content hash the daemon stamped.
 */
export const shapeFindings = sqliteTable(
  'shape_findings',
  {
    id: text('id').$type<ShapeFindingId>().primaryKey(),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    effortKey: text('effort_key').notNull(),
    taskKey: text('task_key'),
    reviewer: text('reviewer').$type<ShapeFindingReviewer>().notNull(),
    kind: text('kind').$type<ShapeFindingKind>().notNull(),
    severity: text('severity').$type<ShapeFindingSeverity>(),
    text: text('text').notNull(),
    state: text('state').$type<ShapeFindingState>().notNull(),
    how: text('how'),
    round: integer('round').notNull(),
    taskHash: text('task_hash'),
    /** An imported finding's document revision and section. */
    revisionId: text('revision_id')
      .$type<ShapeAttachmentRevisionId>()
      .references(() => shapeAttachmentRevisions.id),
    section: text('section'),
    /** An imported finding's reviewer, severity, outcome and full how, in the review's own words. */
    reviewerName: text('reviewer_name'),
    severityText: text('severity_text'),
    outcomeText: text('outcome_text'),
    howDetail: text('how_detail'),
    /** The bundle's key for an imported finding; a re-import upserts by it. */
    bundleKey: text('bundle_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('shape_findings_shape_idx').on(t.shapeId, t.id),
    uniqueIndex('shape_findings_bundle_key_unique')
      .on(t.shapeId, t.bundleKey)
      .where(sql`${t.bundleKey} IS NOT NULL`),
  ],
);

/**
 * The rehearsal read this task at this content hash and reported (Shape spec §7), zero questions
 * included. Written only on the reviewer's closing report; a task edited since has a new hash and no mark.
 */
export const shapeRehearsals = sqliteTable(
  'shape_rehearsals',
  {
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    taskKey: text('task_key').notNull(),
    hash: text('hash').notNull(),
    round: integer('round').notNull(),
    questions: integer('questions').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.shapeId, t.taskKey, t.hash] })],
);

/**
 * What a conversation attaches to an effort: its spec (Shape spec §7), and later diagrams, charts,
 * mockups and an eval. `key` is the proposal's key; Convert sets `goal_id` or `task_id`.
 */
export const shapeAttachments = sqliteTable(
  'shape_attachments',
  {
    id: text('id').$type<ShapeAttachmentId>().primaryKey(),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    kind: text('kind')
      .$type<
        'mermaid' | 'chart' | 'mockup' | 'image' | 'spec' | 'eval' | 'research' | 'plan' | 'guide'
      >()
      .notNull(),
    key: text('key').notNull(),
    /** A record document's key (`p1`); null for an app spec or eval, whose document key is `key`. */
    docKey: text('doc_key'),
    title: text('title'),
    /** The latest revision's text. */
    body: text('body').notNull(),
    goalId: text('goal_id')
      .$type<GoalId>()
      .references(() => goals.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    /** When the builder approved a mock-up as the design target; null while it is not. */
    approvedAt: text('approved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('shape_attachments_shape_idx').on(t.shapeId, t.key),
    uniqueIndex('shape_attachments_one_spec')
      .on(t.shapeId, t.key, t.kind)
      .where(sql`${t.kind} IN ('spec', 'eval')`),
    uniqueIndex('shape_attachments_doc_key_unique')
      .on(t.shapeId, t.docKey)
      .where(sql`${t.docKey} IS NOT NULL`),
  ],
);

/**
 * Every revision of a record document, an app spec or an eval. A revision's text never changes; a new
 * text is the next number. `bundle_number` is the importing bundle's own number for it.
 */
export const shapeAttachmentRevisions = sqliteTable(
  'shape_attachment_revisions',
  {
    id: text('id').$type<ShapeAttachmentRevisionId>().primaryKey(),
    attachmentId: text('attachment_id')
      .$type<ShapeAttachmentId>()
      .notNull()
      .references(() => shapeAttachments.id),
    number: integer('number').notNull(),
    body: text('body').notNull(),
    /** Hex SHA-256 of the body's UTF-8 bytes. */
    sha256: text('sha256').notNull(),
    note: text('note'),
    author: text('author'),
    /** The body's sections (`SectionIndexEntry[]`), read on write. */
    sections: text('sections', { mode: 'json' }).$type<SectionIndexEntry[]>().notNull(),
    bundleNumber: integer('bundle_number'),
    authoredAt: text('authored_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('shape_attachment_revisions_number_unique').on(t.attachmentId, t.number),
    uniqueIndex('shape_attachment_revisions_bundle_number_unique')
      .on(t.attachmentId, t.bundleNumber)
      .where(sql`${t.bundleNumber} IS NOT NULL`),
  ],
);

/** A record entry of a Plan: intent, a fact, an experiment or a name, keyed within its Plan. */
export const shapeEntries = sqliteTable(
  'shape_entries',
  {
    id: text('id').$type<ShapeEntryId>().primaryKey(),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    key: text('key').notNull(),
    kind: text('kind').$type<PlanEntryKind>().notNull(),
    title: text('title').notNull(),
    /** The kind's `PlanEntryBody`, as JSON. */
    body: text('body', { mode: 'json' }).$type<Json>().notNull(),
    anchors: text('anchors', { mode: 'json' }).$type<PlanAnchor[]>().notNull(),
    sources: text('sources', { mode: 'json' }).$type<string[]>().notNull(),
    verified: integer('verified', { mode: 'boolean' }).notNull(),
    checkedAt: text('checked_at'),
    state: text('state').$type<PlanEntryState>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('shape_entries_key_unique').on(t.shapeId, t.key)],
);

/** Each content an entry has had, numbered from 1. Append-only. */
export const shapeEntryVersions = sqliteTable(
  'shape_entry_versions',
  {
    id: text('id').$type<ShapeEntryVersionId>().primaryKey(),
    entryId: text('entry_id')
      .$type<ShapeEntryId>()
      .notNull()
      .references(() => shapeEntries.id),
    number: integer('number').notNull(),
    /** The entry's content fields at this version, as JSON. */
    snapshot: text('snapshot', { mode: 'json' }).$type<Json>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('shape_entry_versions_number_unique').on(t.entryId, t.number)],
);

/**
 * A task made from a Plan: the revision and section it was made from, the shared sections and the
 * record items it cites. The packed columns hold the Plan block its last lane brief carried, verbatim.
 */
export const taskContext = sqliteTable('task_context', {
  taskId: text('task_id')
    .$type<TaskId>()
    .primaryKey()
    .references(() => tasks.id),
  shapeId: text('shape_id')
    .$type<ShapeId>()
    .notNull()
    .references(() => shapes.id),
  revisionId: text('revision_id')
    .$type<ShapeAttachmentRevisionId>()
    .notNull()
    .references(() => shapeAttachmentRevisions.id),
  section: text('section').notNull(),
  shared: text('shared', { mode: 'json' }).$type<string[]>().notNull(),
  cites: text('cites', { mode: 'json' }).$type<string[]>().notNull(),
  packedText: text('packed_text'),
  packedAt: text('packed_at'),
  packedWorkstreamId: text('packed_workstream_id')
    .$type<WorkstreamId>()
    .references(() => workstreams.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One check of one anchor of a fact a task cites, by a workstream at the base commit it read.
 * Append-only: a later check of a new base or version adds rows.
 */
export const taskContextChecks = sqliteTable(
  'task_context_checks',
  {
    id: text('id').$type<TaskContextCheckId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    entryKey: text('entry_key').notNull(),
    entryVersion: integer('entry_version').notNull(),
    anchorIndex: integer('anchor_index').notNull(),
    result: text('result').$type<AnchorResult>().notNull(),
    line: integer('line'),
    checkedCommit: text('checked_commit').notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('task_context_checks_workstream_idx').on(t.workstreamId, t.checkedCommit),
    index('task_context_checks_task_idx').on(t.taskId),
  ],
);

/**
 * A path a task's checkout held uncommitted when the task first launched, or one a session of the
 * task said later is not its work.
 */
export interface StartDirtEntry {
  readonly path: string;
  /** Its size, change time and inode then, as `fileFingerprint` reads them; null when it was gone. */
  readonly fingerprint: string | null;
  /**
   * The deviation in which a session of the task named the path as someone else's edit made while
   * the task ran. Such a path is never the task's, whatever the file holds later.
   */
  readonly leftBy?: DeviationId;
  /** The session that named it, with `leftBy`. */
  readonly leftIn?: SessionId;
  /**
   * The task that held the claim over the path and left it uncommitted when this task was granted
   * that claim in the same checkout: the edit stays that task's while the file is as it was then.
   */
  readonly handedBy?: WorkstreamId;
}

/**
 * What a task's checkout held uncommitted that is not the task's work: what it held when the task
 * first launched, recorded once per task, the paths a session named since in `report_deviation`, and
 * those another task left uncommitted under a claim this task was then granted. A path recorded at launch and still as it was at a step's end, or one a session named, is someone
 * else's edit in a shared checkout, which the step is not sent back to commit.
 */
export const taskStartDirt = sqliteTable('task_start_dirt', {
  taskId: text('task_id')
    .$type<TaskId>()
    .primaryKey()
    .references(() => tasks.id),
  entries: text('entries', { mode: 'json' }).$type<StartDirtEntry[]>().notNull(),
  createdAt: createdAt(),
});

/**
 * A finished workstream's lane time (Shape spec §8): its session spans plus its gate spans, not time
 * queued for a lane or a gate slot. Written once when the workstream finishes; migration 0032
 * backfilled the workstreams finished before it, from sessions only.
 */
export const taskLaneTimes = sqliteTable(
  'task_lane_times',
  {
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .primaryKey()
      .references(() => workstreams.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    laneMinutes: real('lane_minutes').notNull(),
    /** No gate span was recorded for a workstream whose gate ran: it finished before `gate.started`. */
    sessionsOnly: integer('sessions_only', { mode: 'boolean' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('task_lane_times_task_idx').on(t.taskId)],
);

/**
 * A Shape decision's shadow answer about one builder message (spec §9): logged, never shown, and
 * scored against what happened once that is known. Append-only; one per message and decision.
 */
export const shapeShadowAnswers = sqliteTable(
  'shape_shadow_answers',
  {
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .notNull()
      .references(() => shapes.id),
    messageId: text('message_id')
      .$type<ConversationItemId>()
      .notNull()
      .references((): AnySQLiteColumn => conversationItems.id),
    decision: text('decision').$type<JudgeDecision>().notNull(),
    answer: text('answer').$type<'yes' | 'no'>().notNull(),
    confidence: real('confidence').notNull(),
    judgeCallId: text('judge_call_id').$type<JudgeCallId>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.decision] })],
);

/**
 * A Workbench pass (spec §5, §11): the builder works through pages with the agents, live in Your
 * folder, on a branch of its own made at the folder's HEAD. Its one batch carries the branch, the
 * base commit and the pull request. One pass per project is open, closing or abandoning at a time.
 */
export const passes = sqliteTable(
  'passes',
  {
    id: text('id').$type<PassId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    name: text('name').notNull(),
    state: text('state').$type<PassState>().notNull(),
    /** Written in the same write as the pass, once its batch row exists; null only inside that write. */
    batchId: text('batch_id')
      .$type<BatchId>()
      .references((): AnySQLiteColumn => batches.id),
    /** How many pages the pass holds, and so how many of its lanes run (W11). */
    pageCap: integer('page_cap').notNull().default(4),
    /** The model the builder picked for the pass's build sessions; null runs each task's Build cell. */
    model: text('model'),
    /** The effort the builder picked for them; null leaves each task's own. */
    effort: text('effort').$type<Effort>(),
    /** The branch HEAD named when the pass opened. */
    returnBranch: text('return_branch').notNull(),
    /** The commit HEAD was at when the pass opened; the pass's branch starts here. */
    startSha: text('start_sha').notNull(),
    /** The last step of its Abandon that finished; null while it is not abandoning. */
    abandonStep: integer('abandon_step').$type<AbandonStep>(),
    /** The highest shared-change number the pass's branch has landed, or passed over; 0 for none. */
    sharedLanded: integer('shared_landed').notNull().default(0),
    /** The last step of its close that finished; null while it is not closing. */
    closeStep: integer('close_step').$type<CloseStep>(),
    /** The lists the builder confirmed at Close Pass, so a restart runs the same close. */
    closePlan: text('close_plan', { mode: 'json' }).$type<PassCloseRequest>(),
    /** The closed, unsettled pass this one was opened on (D24); null for none. */
    stackedOn: text('stacked_on')
      .$type<PassId>()
      .references((): AnySQLiteColumn => passes.id),
    closedAt: text('closed_at'),
    settledAt: text('settled_at'),
    /** The tip the pass's one review last read (D21). */
    reviewedSha: text('reviewed_sha'),
    /** What the pass's header shows: failing checks, findings, a stack that did not merge. */
    notices: text('notices', { mode: 'json' })
      .$type<PassNotice[]>()
      .notNull()
      .default(sql`'[]'`),
    /** The process group of the changed-files check running after a turn, and its start time. */
    checkPid: integer('check_pid'),
    checkPidStart: text('check_pid_start'),
    /** How the pass's last judged page load went (spec §8.2); null before any. */
    preview: text('preview').$type<PassPreview>(),
    /**
     * The pass's own copy of the repository (spec §3). Null while the pass has no copy; the copy's
     * folder is the batch's `worktree_path`.
     */
    copyId: text('copy_id').$type<CopyId>(),
    /** The copy's readable name, set with its id. */
    copyName: text('copy_name').$type<CopyName>(),
    /** Where the copy stands; `gone` while the pass has none. */
    copyState: text('copy_state').$type<PassCopyState>().notNull().default('gone'),
    /** Whether the copy has ever been `ready`; it never leaves `ready` while the pass is open after that. */
    copyEverReady: integer('copy_ever_ready', { mode: 'boolean' }).notNull().default(false),
    /**
     * Whether the copy's app last started from a proved draft `10db.json` instead of the project's file, so a
     * restart gives the draft back only to a pass that ran one. Null where it was never recorded.
     */
    copyRanDraft: integer('copy_ran_draft', { mode: 'boolean' }),
    /** The step that failed; null unless the copy is `failed`. */
    copyFailedStep: text('copy_failed_step').$type<PassCopyStep>(),
    /** One plain sentence about why the copy failed. */
    copyProblem: text('copy_problem'),
    /** What 10db tried, one plain line each; a JSON array of strings. */
    copyTried: text('copy_tried', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    /** The last lines of the failed step's output, masked. */
    copyTail: text('copy_tail'),
    /** When the copy's making last began; null for a pass whose copy began before it was recorded. */
    copyStartedAt: text('copy_started_at'),
    /** How the copy's dependencies come while it is made; null before its install begins. */
    copyDependencies: text('copy_dependencies').$type<PassCopyDependencies>(),
    /** How long the copy took from its making to its first `ready`, in ms; the project's estimate reads it. */
    copyReadyMs: integer('copy_ready_ms'),
    /** The port the copy's app answers on, once picked. */
    appPort: integer('app_port'),
    appUrl: text('app_url').$type<AppUrl>(),
    /** What the app's check found once it answered (an `AppVerdict`); null while none has run or it passed. */
    copyVerdict: text('copy_verdict', { mode: 'json' }).$type<AppVerdict>(),
    /** When the copy entered the state it is in; the progress clock reads it. */
    copyPhaseAt: text('copy_phase_at'),
    /** What the copy waits for before it goes on (a `PassCopyWait`); null while it waits for nothing. */
    copyWait: text('copy_wait', { mode: 'json' }).$type<PassCopyWait>(),
    /** The teardown command pinned at the start commit, and the commit it was read at. */
    teardownCommand: text('teardown_command'),
    teardownSha: text('teardown_sha'),
    /** A local close's landing (spec §6.4); all null while the pass is not landing. */
    landStep: text('land_step').$type<PassLandStep>(),
    landBase: text('land_base'),
    landCandidate: text('land_candidate'),
    landAttempt: integer('land_attempt'),
    landWait: text('land_wait').$type<PassLandWait>(),
    landWaitDetail: text('land_wait_detail', { mode: 'json' }).$type<string[]>(),
    landRetryAt: text('land_retry_at'),
    openedAt: text('opened_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('passes_project_idx').on(t.projectId),
    uniqueIndex('passes_one_open')
      .on(t.projectId)
      .where(sql`state IN ('OPEN', 'CLOSING', 'ABANDONING')`),
  ],
);

/**
 * One turn of a pass task (Workbench spec §6.2, §11): from the builder message that started it to the
 * end of the agent's work on it. `ended_at` and `ending` are written together, and `settled_at` once
 * the end has been carried through, so a restart between the two finishes the turn by its `ending`.
 */
export const passTurns = sqliteTable(
  'pass_turns',
  {
    id: text('id').$type<PassTurnId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    sessionId: text('session_id')
      .$type<SessionId>()
      .references(() => sessions.id),
    /** The task's turn number, from 1. */
    seq: integer('seq').notNull(),
    messageId: text('message_id')
      .$type<TaskMessageId>()
      .references((): AnySQLiteColumn => conversationItems.id),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    ending: text('ending').$type<PassTurnEnding>(),
    settledAt: text('settled_at'),
    /** The task's kept commit after the turn; may stay null while the task never changed a page file. */
    keptSha: text('kept_sha'),
    /** The pass branch tip the work was compared with; null until the turn's work is kept. */
    keptBaseSha: text('kept_base_sha'),
    /** The highest shared-change number granted in the pass when the turn ended; null with none. */
    sharedSeq: integer('shared_seq'),
    check: text('check').$type<PassTurnCheck>().notNull().default('none'),
    readyAt: text('ready_at'),
    openedAt: text('opened_at'),
    answeredAt: text('answered_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('pass_turns_task_seq').on(t.taskId, t.seq),
    index('pass_turns_workstream_idx').on(t.workstreamId),
    uniqueIndex('pass_turns_one_open')
      .on(t.taskId)
      .where(sql`ended_at IS NULL`),
  ],
);

/**
 * A take-out of a task from a pass (Workbench spec §5.4), one row per task and pass: the last step that
 * finished, so a restart goes on from the next; the kept commit it made; the files the put-back left;
 * and the shared changes chosen Drop.
 */
export const passTakeOuts = sqliteTable(
  'pass_take_outs',
  {
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    passId: text('pass_id')
      .$type<PassId>()
      .notNull()
      .references(() => passes.id),
    step: integer('step').$type<TakeOutStep>().notNull(),
    /** How many times steps 1 to 3 have run: three at most. */
    tries: integer('tries').notNull().default(0),
    keptSha: text('kept_sha'),
    keptBaseSha: text('kept_base_sha'),
    /** Files the put-back did not write, because they changed after they were checked. */
    left: text('left', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    /** The shared-change numbers chosen Drop. */
    drops: text('drops', { mode: 'json' })
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'`),
    /** The take-out ran inside an Abandon or was a Discard, which deletes the page's changes rather than keeping them. */
    discarded: integer('discarded', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.passId] })],
);

/**
 * A pass task's hold on a shared area for one turn (Workbench spec §7.2, §11), one per shared grant:
 * its number on the pass's chain, given in the grant's own write, and the commit at
 * `refs/10db/passes/<pass id>/holds/<claim id>` that holds the content of the record. `closed_at` is
 * written when the turn's end keeps it, with `empty` when it changed nothing.
 */
export const passHolds = sqliteTable(
  'pass_holds',
  {
    claimId: text('claim_id')
      .$type<ClaimId>()
      .primaryKey()
      .references(() => claims.id),
    passId: text('pass_id')
      .$type<PassId>()
      .notNull()
      .references(() => passes.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    area: text('area').notNull(),
    seq: integer('seq').notNull(),
    recordSha: text('record_sha').notNull(),
    grantedAt: text('granted_at').notNull(),
    closedAt: text('closed_at'),
    empty: integer('empty', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('pass_holds_pass_seq').on(t.passId, t.seq)],
);

/**
 * A hold's record, taken at its grant: each path of the area that differed from the chain's tip, with
 * the hash of its content on disk, or null for a deleted file. A record, written once.
 */
export const passHoldPaths = sqliteTable(
  'pass_hold_paths',
  {
    claimId: text('claim_id')
      .$type<ClaimId>()
      .notNull()
      .references(() => passHolds.claimId),
    path: text('path').notNull(),
    blob: text('blob'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.claimId, t.path] })],
);

/**
 * One commit of a pass's shared chain (Workbench spec §7.2, §11), numbered as its hold: the paths it
 * sets and their content, replaced while the hold is open. A drop is a row of its own (`drop_of`), and
 * the change it puts back names it (`dropped_by`).
 */
export const passSharedChanges = sqliteTable(
  'pass_shared_changes',
  {
    passId: text('pass_id')
      .$type<PassId>()
      .notNull()
      .references(() => passes.id),
    seq: integer('seq').notNull(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    sha: text('sha').notNull(),
    paths: text('paths', { mode: 'json' }).$type<string[]>().notNull(),
    blobs: text('blobs', { mode: 'json' }).$type<Record<string, string | null>>().notNull(),
    dirtyKept: integer('dirty_kept', { mode: 'boolean' }).notNull().default(false),
    landedSha: text('landed_sha'),
    droppedBy: integer('dropped_by'),
    dropOf: integer('drop_of'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.passId, t.seq] })],
);

/**
 * A sign-off that waits for another page's hold to close (Workbench spec §9.2 step 0), one per task,
 * so a restart finds it and lands at once, or waits again.
 */
export const passSignOffs = sqliteTable('pass_sign_offs', {
  taskId: text('task_id')
    .$type<TaskId>()
    .primaryKey()
    .references(() => tasks.id),
  passId: text('pass_id')
    .$type<PassId>()
    .notNull()
    .references(() => passes.id),
  waitsFor: text('waits_for')
    .$type<ClaimId>()
    .notNull()
    .references(() => passHolds.claimId),
  askedAt: text('asked_at').notNull(),
});

/**
 * A picture of the builder's app taken for a task (Workbench spec §10, §11): its file lies under the data
 * directory by its hash, and a file no unpruned row names is deleted. A pruned row keeps its record.
 */
export const taskScreens = sqliteTable(
  'task_screens',
  {
    id: text('id').$type<TaskScreenId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    turnId: text('turn_id')
      .$type<PassTurnId>()
      .references(() => passTurns.id),
    kind: text('kind').$type<ScreenKind>().notNull(),
    route: text('route').notNull(),
    viewport: text('viewport', { mode: 'json' }).$type<ScreenViewport>().notNull(),
    theme: text('theme').$type<ScreenTheme>().notNull(),
    sha256: text('sha256').notNull(),
    size: integer('size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    storedPath: text('stored_path').notNull(),
    /** The pass turn's kept commit, or the folder's HEAD, the picture was taken at. */
    keptSha: text('kept_sha'),
    /** The page was ready when the picture was taken (`pictures/page-ready.ts`); an unsettled before or after is never paired or sent. */
    settled: integer('settled', { mode: 'boolean' }).notNull().default(true),
    /** Why it did not settle; null when it did. */
    settleReason: text('settle_reason'),
    /** The date the page read all through the shot; its after reads the same one, so relative times match. */
    pageTime: text('page_time'),
    /** The grid cells that moved by themselves while it settled, ignored when it is compared. */
    motionCells: text('motion_cells', { mode: 'json' })
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'`),
    /**
     * The hash of the page's full-page PNG (at most 8,000 px high) taken beside this viewport shot, and the page's
     * aria snapshot text; null for a picture taken without them, one of a taller page, and every other kind.
     */
    fullSha256: text('full_sha256'),
    ariaText: text('aria_text'),
    /** The page's live-text boxes (`LiveBox[]`, document coordinates), masked and set aside when the verdict compares. */
    liveBoxes: text('live_boxes', { mode: 'json' })
      .$type<LiveBox[]>()
      .notNull()
      .default(sql`'[]'`),
    /** A lane picture's page address (origin and path), title and the lane's note; null on every other kind. */
    url: text('url'),
    title: text('title'),
    note: text('note'),
    /** The session that got a lane picture as an image block; null when it went as a path only. */
    sentSessionId: text('sent_session_id').$type<SessionId>(),
    createdAt: createdAt(),
    prunedAt: text('pruned_at'),
  },
  (t) => [
    index('task_screens_task_idx').on(t.taskId, t.createdAt),
    index('task_screens_sha_idx').on(t.sha256),
    index('task_screens_full_sha_idx').on(t.fullSha256),
  ],
);

/**
 * The images made of a route (`pictures/composite.ts`): the comparison of a changed route's before and after,
 * the change outlined, one per route and look it leads, and the GIF of its replayed story. One row per after
 * and format, so a route keeps both. Made with the task's verdict and replaced with it; each file lies under
 * `screens/` by hash.
 */
export const taskPictureComposites = sqliteTable(
  'task_picture_composites',
  {
    afterId: text('after_id')
      .$type<TaskScreenId>()
      .notNull()
      .references(() => taskScreens.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    /** The settled before the route was compared with; null for a step GIF of an `after_only` or `unsettled` route. */
    beforeId: text('before_id')
      .$type<TaskScreenId>()
      .references(() => taskScreens.id),
    route: text('route').notNull(),
    viewport: text('viewport', { mode: 'json' }).$type<ScreenViewport>().notNull(),
    theme: text('theme').$type<ScreenTheme>().notNull(),
    sha256: text('sha256').notNull(),
    storedPath: text('stored_path').notNull(),
    /** The file's format: a PNG composite, or a step GIF. */
    format: text('format').$type<PictureFormat>().notNull().default('png'),
    size: integer('size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    /** What changed, in words (from the two aria snapshots); null when the text did not change. */
    caption: text('caption'),
    /** The other looks of the route that changed the same way, in words ("same in dark and at 768"); null for none. */
    alsoIn: text('also_in'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.afterId, t.format] }),
    index('task_picture_composites_task_idx').on(t.taskId),
    index('task_picture_composites_sha_idx').on(t.sha256),
  ],
);

/**
 * What a task's after pictures came to (`TaskPictureVerdict`), made once when its after capture ends and
 * keyed to the newest after; a reopened task's new after replaces it.
 */
export const taskPictureVerdicts = sqliteTable('task_picture_verdicts', {
  taskId: text('task_id')
    .$type<TaskId>()
    .primaryKey()
    .references(() => tasks.id),
  afterId: text('after_id').$type<TaskScreenId>().notNull(),
  routes: text('routes', { mode: 'json' }).$type<RoutePictureVerdict[]>().notNull(),
  computedAt: text('computed_at').notNull(),
});

/**
 * A mock-up drawn and its page shot as it is now, kept with the verdict (plan-in-sessions spec §4): one row
 * per task checked, by a Design review of the plan (`task_id` null: its tasks are still plan rows, named by
 * the mock-up's `attachment_id`) or by a lane's `check_design`. Its files lie under `screens/` by hash.
 */
export const designChecks = sqliteTable(
  'design_checks',
  {
    id: text('id').$type<DesignCheckId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    shapeId: text('shape_id')
      .$type<ShapeId>()
      .references(() => shapes.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    attachmentId: text('attachment_id')
      .$type<ShapeAttachmentId>()
      .notNull()
      .references(() => shapeAttachments.id),
    purpose: text('purpose').$type<DesignCheckPurpose>().notNull(),
    /** The drawn mock-up's PNG hash; null when it could not be drawn. */
    mockupSha256: text('mockup_sha256'),
    shots: text('shots', { mode: 'json' }).$type<DesignCheckShot[]>().notNull(),
    designMdPath: text('design_md_path'),
    verdict: text('verdict'),
    createdAt: createdAt(),
  },
  (t) => [index('design_checks_task_idx').on(t.taskId, t.createdAt)],
);

/**
 * A page whose turn broke the pass's preview (Workbench spec §8.2, §11): the route it loaded, what the
 * error overlay said, the turn that broke it, how many turns running it stayed broken, the Move card it
 * raised and the thread notice that offers it to the agent. One open mark per pass and page; a turn of
 * the page that loads cleanly mends it.
 */
export const passPreviewMarks = sqliteTable(
  'pass_preview_marks',
  {
    id: text('id').$type<PassPreviewMarkId>().primaryKey(),
    passId: text('pass_id')
      .$type<PassId>()
      .notNull()
      .references(() => passes.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    route: text('route').notNull(),
    turnId: text('turn_id')
      .$type<PassTurnId>()
      .notNull()
      .references(() => passTurns.id),
    /** The error overlay's text; null when the document itself failed to load. */
    overlay: text('overlay'),
    brokenAt: text('broken_at').notNull(),
    turns: integer('turns').notNull().default(1),
    mendedAt: text('mended_at'),
    cardId: text('card_id')
      .$type<InboxItemId>()
      .references(() => inboxItems.id),
    noticeId: text('notice_id')
      .$type<TaskMessageId>()
      .references((): AnySQLiteColumn => conversationItems.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('pass_preview_marks_one_open')
      .on(t.passId, t.taskId)
      .where(sql`mended_at IS NULL`),
  ],
);

/**
 * A route an agent named with `report_pages` (Workbench spec §10), kept for the pictures of its turn
 * (a pass page) or its run (a task outside a pass). A record, written once.
 */
export const taskPageReports = sqliteTable(
  'task_page_reports',
  {
    id: text('id').$type<TaskPageReportId>().primaryKey(),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    turnId: text('turn_id')
      .$type<PassTurnId>()
      .references(() => passTurns.id),
    route: text('route').notNull(),
    /** The steps a lane reported for the route (`report_pages` stories); null for none. A newer story overwrites it. */
    story: text('story', { mode: 'json' }).$type<StoryStep[]>(),
    /** When the story was written; a rehearsal's result belongs to the story with this time. */
    storyAt: text('story_at'),
    /** The latest rehearsal of the story; null before one ends or after the story changes. */
    rehearsal: text('rehearsal', { mode: 'json' }).$type<StoryRehearsal>(),
    createdAt: createdAt(),
  },
  (t) => [index('task_page_reports_task_idx').on(t.taskId, t.workstreamId)],
);

/**
 * A call an unattended lane skipped, or a question it was answered at once (trust line §5): a record,
 * written once. One row per tool use id in a run, so a call the broker skipped and Claude Code then
 * reports as denied is one row.
 */
export const skippedActions = sqliteTable(
  'skipped_actions',
  {
    id: text('id').$type<SkippedActionId>().primaryKey(),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    sessionId: text('session_id')
      .$type<SessionId>()
      .references(() => sessions.id),
    toolName: text('tool_name').notNull(),
    toolUseId: text('tool_use_id'),
    /** The call's key (`callKey`); null for a question, which nothing approves. */
    callKey: text('call_key'),
    summary: text('summary').notNull(),
    /** The summary was cut: the builder never sees the whole call, so intent can't approve it. */
    summaryCut: integer('summary_cut', { mode: 'boolean' }).notNull().default(false),
    kind: text('kind').$type<SkipKind>().notNull(),
    /** Not `limit`, a word hand-written SQL reserves. */
    limitName: text('limit_name').$type<LimitName>(),
    reason: text('reason').notNull(),
    source: text('source').$type<SkipSource>().notNull(),
    /** The program the shell call runs (`trust/program-key.ts`); null for a call with no key. */
    programKey: text('program_key'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('skipped_actions_one_per_call')
      .on(t.workstreamId, t.toolUseId)
      .where(sql`tool_use_id IS NOT NULL`),
    index('skipped_actions_workstream_idx').on(t.workstreamId),
  ],
);

/**
 * A lane's question, the option its run went ahead with, and how the answer compared: one row per
 * card, written when the lane asks and settled when the card is answered.
 */
export const assumptions = sqliteTable(
  'assumptions',
  {
    id: text('id').$type<AssumptionId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    inboxItemId: text('inbox_item_id')
      .$type<InboxItemId>()
      .notNull()
      .references(() => inboxItems.id),
    category: text('category').$type<QuestionCategory>().notNull(),
    topic: text('topic'),
    question: text('question').notNull(),
    options: text('options', { mode: 'json' }).$type<string[]>().notNull(),
    /** The option the run went ahead with; null when nothing was assumed. */
    assumed: text('assumed'),
    undo: text('undo'),
    outcome: text('outcome').$type<AssumptionOutcome>().notNull(),
    answer: text('answer'),
    /** The task an overriding answer filed. */
    changeTaskId: text('change_task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    answeredAt: text('answered_at'),
  },
  (t) => [
    uniqueIndex('assumptions_inbox_item_idx').on(t.inboxItemId),
    index('assumptions_project_answered_idx').on(t.projectId, t.answeredAt),
  ],
);

/**
 * Who checks each of a task's acceptance criteria and when: advice, never a block. Keyed by the
 * criterion's text, so a reworded criterion is a new row; the fingerprint is the criteria the marks
 * were made for.
 */
export const criterionMarks = sqliteTable(
  'criterion_marks',
  {
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    criterion: text('criterion').notNull(),
    verifier: text('verifier').$type<CriterionVerifier>().notNull(),
    phase: text('phase').$type<CriterionPhase>().notNull(),
    why: text('why').notNull(),
    by: text('by').$type<'rules' | 'judge'>().notNull(),
    fingerprint: text('fingerprint').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.criterion] })],
);

/** The skips the builder approved for a follow-up task, by Run these now. */
export const skipApprovals = sqliteTable(
  'skip_approvals',
  {
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id),
    skippedActionId: text('skipped_action_id')
      .$type<SkippedActionId>()
      .notNull()
      .references(() => skippedActions.id),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.skippedActionId] })],
);

/**
 * Each check of an ended unattended run for its Skipped while you were away item: the newest skip it
 * covered, the commit its config was read through, and the item it raised (null when there was
 * nothing new to say). A run is listed once per
 * ending, and a crash between the end and the item leaves no row, so the start-up sweep raises it.
 */
export const skipListings = sqliteTable(
  'skip_listings',
  {
    id: text('id').$type<SkipListingId>().primaryKey(),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id),
    throughSkipId: text('through_skip_id')
      .$type<SkippedActionId>()
      .references(() => skippedActions.id),
    inboxItemId: text('inbox_item_id')
      .$type<InboxItemId>()
      .references(() => inboxItems.id),
    /**
     * The commit the check read the run's config through; null when it read none (its changed paths
     * couldn't be read, or a pass lists no config), so the next ending reads from the check before.
     */
    configHead: text('config_head'),
    createdAt: createdAt(),
  },
  (t) => [index('skip_listings_workstream_idx').on(t.workstreamId)],
);

/**
 * A follow-up Run these now made: the run whose skips it runs, approved, and that run's batch,
 * stamped once when it starts. Pending while unstarted and its task neither done nor removed.
 */
export const skipFollowUps = sqliteTable('skip_follow_ups', {
  taskId: text('task_id')
    .$type<TaskId>()
    .primaryKey()
    .references(() => tasks.id),
  sourceWorkstreamId: text('source_workstream_id')
    .$type<WorkstreamId>()
    .notNull()
    .references(() => workstreams.id),
  sourceBatchId: text('source_batch_id')
    .$type<BatchId>()
    .references(() => batches.id),
  startedAt: text('started_at'),
  createdAt: createdAt(),
});

/**
 * A step the builder can try once a finished task is in their hands, gathered per goal (or per project for a task
 * outside one). Gone with its project, task or run; a removed goal's steps fall to the project's list.
 */
export const qaChecklistItems = sqliteTable(
  'qa_checklist_items',
  {
    id: text('id').$type<QaChecklistItemId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    goalId: text('goal_id')
      .$type<GoalId>()
      .references(() => goals.id, { onDelete: 'set null' }),
    taskId: text('task_id')
      .$type<TaskId>()
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    workstreamId: text('workstream_id')
      .$type<WorkstreamId>()
      .notNull()
      .references(() => workstreams.id, { onDelete: 'cascade' }),
    step: text('step').notNull(),
    /** Why it is the builder's and how to check it; null on a step stored without one. */
    note: text('note'),
    createdAt: createdAt(),
    /** When the builder ticked it; null while it is open. */
    doneAt: text('done_at'),
  },
  (t) => [
    uniqueIndex('qa_checklist_items_step_idx').on(t.workstreamId, t.step),
    index('qa_checklist_items_list_idx').on(t.projectId, t.goalId),
  ],
);

/**
 * The fix task a run's unproven criteria were filed as, and which fix round it is. Keyed by the run, which it goes
 * with; a deleted fix task leaves the row with no task, so the sweep sees the run's fix is gone.
 */
export const unprovenFollowUps = sqliteTable('unproven_follow_ups', {
  sourceWorkstreamId: text('source_workstream_id')
    .$type<WorkstreamId>()
    .primaryKey()
    .references(() => workstreams.id, { onDelete: 'cascade' }),
  taskId: text('task_id')
    .$type<TaskId>()
    .references(() => tasks.id, { onDelete: 'set null' }),
  round: integer('round').notNull(),
  createdAt: createdAt(),
});

/**
 * The tasks whose checks a test file has flaked in, kept for the "Fix flaky test file" task 10db filed for it. Written only
 * by the daemon's flaky-test path, so a task a lane files with the same title and words is no record: a project's
 * quarantine reads this table, never a title or a description. Gone with the task.
 */
export const flakyTestFiles = sqliteTable('flaky_test_files', {
  taskId: text('task_id')
    .$type<TaskId>()
    .primaryKey()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .$type<ProjectId>()
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  file: text('file').notNull(),
  /** The tasks whose checks flaked in the file, each once: one lane's repeats are one flake. */
  sourceTaskIds: text('source_task_ids', { mode: 'json' }).$type<TaskId[]>().notNull(),
  updatedAt: updatedAt(),
});

/**
 * The task an acceptance check filed `taskId` to finish: what the builder sent back from an acceptance card, or an
 * unproven-checks fix. A stored link, so editing the task's words never detaches it. Gone with either task.
 */
export const acceptanceFollowUps = sqliteTable('acceptance_follow_ups', {
  taskId: text('task_id')
    .$type<TaskId>()
    .primaryKey()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  sourceTaskId: text('source_task_id')
    .$type<TaskId>()
    .notNull()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
});

/**
 * A problem a project's sessions ran into: one row per problem, counting its repeats. `text` is fixed words 10db
 * built or a note that passed the secret check, never a command, a path or output. `createdAt` is first seen.
 */
export const frictionEntries = sqliteTable(
  'friction_entries',
  {
    id: text('id').$type<FrictionEntryId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<FrictionKind>().notNull(),
    fingerprint: text('fingerprint').notNull(),
    text: text('text').notNull(),
    count: integer('count').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    /** When the batch review last read it; null while it waits for one. */
    reviewedAt: text('reviewed_at'),
    verdict: text('verdict').$type<FrictionVerdict>(),
    /** The task filed for it, once the builder filed its proposal. */
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('friction_entries_fingerprint_idx').on(t.projectId, t.fingerprint)],
);

/**
 * A Knowledge interview: its subject, what it was made from, and its questions with their answers, so that one left
 * half done is there after a restart. What it saves are ordinary principles and decisions.
 */
export const interviews = sqliteTable(
  'interviews',
  {
    id: text('id').$type<InterviewId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    state: text('state').$type<InterviewState>().notNull(),
    title: text('title').notNull(),
    reason: text('reason').notNull(),
    parts: text('parts', { mode: 'json' }).$type<string[]>().notNull(),
    basis: text('basis', { mode: 'json' }).$type<InterviewEvidence[]>().notNull(),
    /** Null until it is started and its questions are written. */
    questions: text('questions', { mode: 'json' }).$type<InterviewQuestion[]>(),
    /** What the answers would become, for the builder to check; null while any answer may still change. */
    drafts: text('drafts', { mode: 'json' }).$type<InterviewDraft[]>(),
    /** How many records it saved. */
    saved: integer('saved').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('interviews_project_idx').on(t.projectId, t.state)],
);

/**
 * A call the builder allowed in a project from now on (Always in this project, trust line §5): the limit its
 * card named, or none, and a one-line target every judge reads. Gone with its project.
 */
export const trustGrants = sqliteTable(
  'trust_grants',
  {
    id: text('id').$type<TrustGrantId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Not `limit`, a word hand-written SQL reserves. */
    limitName: text('limit_name').$type<LimitName>(),
    target: text('target').notNull(),
    sourceInboxId: text('source_inbox_id').$type<InboxItemId>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('trust_grants_project_idx').on(t.projectId),
    check(
      'trust_grants_limit_name',
      sql`${t.limitName} IS NULL OR ${t.limitName} IN ('destroys_data', 'sends_data_out', 'reads_secrets', 'writes_live')`,
    ),
  ],
);

/**
 * A standing approval of a kind of command in a project (a precedent): one per project, program key and scope.
 * Every judge weighs it after the limits, and none reads it as a limit's clearance. Gone with its project.
 */
export const trustPrecedents = sqliteTable(
  'trust_precedents',
  {
    id: text('id').$type<TrustPrecedentId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    programKey: text('program_key').notNull(),
    scope: text('scope').$type<PrecedentScope>().notNull(),
    /** One line, the builder's to edit. */
    kind: text('kind').notNull(),
    /** Up to five calls the builder saw, each one line. */
    examples: text('examples', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    /** sha256 of the committed text the kind ran at approval; null when there was none. */
    runsHash: text('runs_hash'),
    state: text('state').$type<PrecedentState>().notNull(),
    uses: integer('uses').notNull().default(0),
    lastUsedAt: text('last_used_at'),
    conflicts: integer('conflicts').notNull().default(0),
    sourceInboxId: text('source_inbox_id').$type<InboxItemId>(),
    /** When the builder last approved or kept it; null for a kind only ever declined. */
    approvedAt: text('approved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    endedAt: text('ended_at'),
  },
  (t) => [
    uniqueIndex('trust_precedents_one_per_key').on(t.projectId, t.programKey, t.scope),
    check('trust_precedents_state', sql`${t.state} IN ('active', 'paused', 'declined', 'revoked')`),
    check('trust_precedents_scope', sql`${t.scope} IN ('copy', 'project')`),
    check('trust_precedents_approved', sql`${t.state} <> 'active' OR ${t.approvedAt} IS NOT NULL`),
  ],
);

/** A phone or other device paired to share this Mac; the row stays after a revoke so its history reads. */
export const devices = sqliteTable('devices', {
  id: text('id').$type<DeviceId>().primaryKey(),
  label: text('label').notNull(),
  platform: text('platform').$type<DevicePlatform>().notNull(),
  /** Lower-case hex SHA-256 of the token's secret; the secret itself is never stored. */
  tokenHash: text('token_hash').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
});

/** A Web Push subscription of a device; deleted with the device and when it is revoked. */
export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text('id').$type<PushSubscriptionId>().primaryKey(),
  deviceId: text('device_id')
    .$type<DeviceId>()
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * A live run of an eval suite the builder started from 10db: what ran as the confirm window showed it, how it
 * ended and the output's last lines. The stop command is kept so a run a crash left can still be stopped.
 */
export const evalLiveRuns = sqliteTable(
  'eval_live_runs',
  {
    id: text('id').$type<EvalLiveRunId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    suiteKey: text('suite_key').$type<EvalSuiteKey>().notNull(),
    command: text('command').notNull(),
    stopCommand: text('stop_command'),
    previewHash: text('preview_hash').notNull(),
    docker: integer('docker', { mode: 'boolean' }).notNull(),
    hostsJson: text('hosts_json').notNull(),
    envFilesJson: text('env_files_json').notNull(),
    /** A capped run is stored `stopped` with `capped_at` set, so the state check needs no rebuild. */
    state: text('state')
      .$type<Exclude<EvalLiveRunState, typeof EvalLiveRunState.Capped>>()
      .notNull(),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    exitCode: integer('exit_code'),
    tail: text('tail').notNull().default(''),
    costShownUsd: real('cost_shown_usd'),
    stopRan: integer('stop_ran', { mode: 'boolean' }).notNull().default(false),
    logPath: text('log_path').notNull(),
    /** The models a sweep step picked (a JSON array of strings); null for a plain Run. */
    modelsJson: text('models_json'),
    /** The sweep this run is a step of; no foreign key, so a sweep's row never blocks a run's. */
    sweepId: text('sweep_id').$type<EvalSweepId>(),
    /** The account the run bills; no foreign key, so removing an account keeps its runs. Null for none. */
    accountId: text('account_id').$type<AccountId>(),
    /** How the run's spend is counted on that account; null when it bills none. */
    spendMode: text('spend_mode').$type<EvalLiveSpend>(),
    capUsd: real('cap_usd'),
    /** Spend so far while running, then what the run cost; null when unknown. */
    spentUsd: real('spent_usd'),
    /** When spend reached the cap and 10db stopped the run. */
    cappedAt: text('capped_at'),
  },
  (t) => [
    index('eval_live_runs_project_idx').on(t.projectId, t.suiteKey, t.startedAt),
    check(
      'eval_live_runs_state',
      sql`${t.state} IN ('running', 'passed', 'failed', 'stopped', 'timed_out', 'interrupted')`,
    ),
  ],
);

/**
 * A model sweep of one eval suite: the models it tries in step order (`steps_json`, each step's state, estimate,
 * cost and live run), the spend cap, and how it ended. At most one is `running` per project.
 */
export const evalSweeps = sqliteTable(
  'eval_sweeps',
  {
    id: text('id').$type<EvalSweepId>().primaryKey(),
    projectId: text('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    suiteKey: text('suite_key').$type<EvalSuiteKey>().notNull(),
    kind: text('kind').$type<EvalSweepKind>().notNull(),
    state: text('state').$type<EvalSweepState>().notNull(),
    reason: text('reason').$type<EvalSweepReason>(),
    reasonText: text('reason_text'),
    capUsd: real('cap_usd').notNull(),
    /** The models as the builder picked them, which `preview_hash` covers. */
    modelsJson: text('models_json').notNull(),
    previewHash: text('preview_hash').notNull(),
    stepsJson: text('steps_json').notNull(),
    winner: text('winner'),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
  },
  (t) => [
    index('eval_sweeps_project_idx').on(t.projectId, t.suiteKey, t.startedAt),
    check('eval_sweeps_state', sql`${t.state} IN ('running', 'found', 'done', 'stopped')`),
  ],
);

/** The hosts a link's reviewer's browser may call, as the project had them at Create. */
export interface ReviewLinkCommands {
  browserHosts: string[];
}

/**
 * A review link (review loop spec §3, §8): one page's work served behind the door to one reviewer. The secret
 * is never stored, only its SHA-256. The byte quota is counted from `quota_from`: `bytes_run` is what the
 * door has counted since then, and `bytes_used` what earlier counts came to.
 */
export const reviewLinks = sqliteTable(
  'review_links',
  {
    id: text('id').$type<ReviewLinkId>().primaryKey(),
    projectId: text('project_id').$type<ProjectId>().notNull(),
    passId: text('pass_id').$type<PassId>().notNull(),
    taskId: text('task_id').$type<TaskId>().notNull(),
    route: text('route').notNull(),
    /** The reviewer's name as the link shows it. */
    name: text('name').notNull(),
    stakeholderId: text('stakeholder_id')
      .$type<PersonId>()
      .references(() => people.id),
    label: text('label').$type<ReviewLabel>().notNull().unique(),
    hostname: text('hostname').notNull(),
    /** Lower-case hex SHA-256 of the link's secret. */
    secretHash: text('secret_hash').notNull(),
    /** The link's address, which carries its secret; null once the link has Ended or Failed. */
    url: text('url'),
    epoch: integer('epoch').notNull().default(0),
    passwordSet: integer('password_set', { mode: 'boolean' }).notNull().default(false),
    state: text('state').$type<ReviewLinkState>().notNull(),
    /** Why the link is Failed or Broken. */
    failure: text('failure'),
    liveGeneration: integer('live_generation'),
    commands: text('commands', { mode: 'json' }).$type<ReviewLinkCommands>().notNull(),
    adapter: text('adapter', { mode: 'json' }).$type<GuestAdapter>().notNull(),
    quotaFrom: text('quota_from').notNull(),
    bytesUsed: integer('bytes_used').notNull().default(0),
    bytesRun: integer('bytes_run').notNull().default(0),
    expiresAt: text('expires_at').notNull(),
    endedAt: text('ended_at'),
    /** When the router last heard the link's end; null while it is owed. */
    routerToldAt: text('router_told_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('review_links_state_idx').on(t.state)],
);

/** One version of a link's page, numbered from 1, shown by the project's app in a copy of its own. */
export const reviewGenerations = sqliteTable(
  'review_generations',
  {
    id: text('id').$type<ReviewGenerationId>().primaryKey(),
    linkId: text('link_id')
      .$type<ReviewLinkId>()
      .notNull()
      .references(() => reviewLinks.id),
    number: integer('number').notNull(),
    /** The review commit the generation's copy is cut at; null until it is made. */
    reviewSha: text('review_sha'),
    throughTurn: text('through_turn')
      .$type<PassTurnId>()
      .references(() => passTurns.id),
    state: text('state').$type<ReviewGenerationState>().notNull(),
    /** When its copy was made and its app began to start; null before. */
    builtAt: text('built_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('review_generations_link_number').on(t.linkId, t.number)],
);

/** A note a reviewer sent, keyed by the router's id, so a note pulled twice is stored once. */
export const reviewNotes = sqliteTable(
  'review_notes',
  {
    id: text('id').$type<ReviewNoteId>().primaryKey(),
    linkId: text('link_id')
      .$type<ReviewLinkId>()
      .notNull()
      .references(() => reviewLinks.id),
    sendId: text('send_id').$type<ReviewSendId>().notNull(),
    generation: integer('generation').notNull(),
    route: text('route').notNull(),
    pick: text('pick', { mode: 'json' }).$type<ReviewPick>(),
    text: text('text').notNull(),
    /** The task picture of the note's element, once the Mac has taken it. */
    cropId: text('crop_id'),
    /** Whether the Mac still owes a picture of the element: `pending`, `taken` or `none`. */
    cropState: text('crop_state').$type<ReviewCropState>().notNull().default('none'),
    /** Arrived after its link ended on the Mac. */
    late: integer('late', { mode: 'boolean' }).notNull().default(false),
    receivedAt: text('received_at').notNull(),
    closedAt: text('closed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('review_notes_link_received_idx').on(t.linkId, t.receivedAt)],
);

/**
 * A Radar run: one execution of 10db's research session over the projects it was pointed at. The report it
 * files is stored here (`brief`, `claims`, `set_aside`) and its findings in `research_findings`.
 */
export const researchRuns = sqliteTable(
  'research_runs',
  {
    id: text('id').$type<ResearchRunId>().primaryKey(),
    trigger: text('trigger').$type<ResearchTrigger>().notNull(),
    /** The Check text: a link, a pasted report or a question. */
    input: text('input').notNull(),
    /** The projects the run read, as the builder chose them; empty when `all_projects`. */
    projectIds: text('project_ids', { mode: 'json' }).$type<ProjectId[]>().notNull(),
    allProjects: integer('all_projects', { mode: 'boolean' }).notNull(),
    /** Where findings' Knowledge goes: the builder-wide `you` scope or one project's. */
    targetScope: text('target_scope').$type<KnowledgeScope>().notNull(),
    targetProjectId: text('target_project_id')
      .$type<ProjectId>()
      .references(() => projects.id),
    accountId: text('account_id').$type<AccountId>(),
    state: text('state').$type<ResearchRunState>().notNull(),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    /** Why a run failed or was cut short. */
    error: text('error'),
    searchMode: text('search_mode').$type<ResearchSearchMode>().notNull(),
    conversationId: text('conversation_id').$type<ConversationId>(),
    brief: text('brief'),
    claims: text('claims', { mode: 'json' }).$type<StoredClaim[]>().notNull(),
    setAside: text('set_aside', { mode: 'json' }).$type<ReportSetAside[]>().notNull(),
    tokens: integer('tokens'),
    /** The topic that made the run; cleared when the topic is deleted. */
    topicId: text('topic_id')
      .$type<ResearchTopicId>()
      .references(() => researchTopics.id, { onDelete: 'set null' }),
    /** When the builder archived a one-off check; null while the rail and Home show it. */
    archivedAt: text('archived_at'),
    /** What the report is called: the name the run filed, or the builder's rename. */
    name: text('name'),
    /** The chat Discuss Report opened about the report; Discuss returns it while it stays open. */
    discussionChatId: text('discussion_chat_id').$type<ChatId>(),
    /** The model and effort the run launches on; null is the account's default. */
    model: text('model'),
    effort: text('effort').$type<Effort>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('research_runs_topic_idx').on(t.topicId, t.startedAt),
    index('research_runs_started_idx').on(t.startedAt),
    index('research_runs_conversation_idx').on(t.conversationId),
  ],
);

/** A standing research question that runs on a rhythm; a draft is one still being written in New Topic. */
export const researchTopics = sqliteTable(
  'research_topics',
  {
    id: text('id').$type<ResearchTopicId>().primaryKey(),
    state: text('state').$type<TopicState>().notNull(),
    name: text('name').notNull(),
    objective: text('objective').notNull(),
    /** The projects the topic reads: every active one, or the ones named. */
    projects: text('projects', { mode: 'json' }).$type<ResearchProjects>().notNull(),
    measures: text('measures', { mode: 'json' }).$type<string[]>().notNull(),
    reads: text('reads', { mode: 'json' }).$type<string[]>().notNull(),
    exclusions: text('exclusions', { mode: 'json' }).$type<string[]>().notNull(),
    sources: text('sources', { mode: 'json' }).$type<TopicSource[]>().notNull(),
    rhythm: text('rhythm', { mode: 'json' }).$type<TopicRhythm>(),
    accountId: text('account_id').$type<AccountId>(),
    capTokens: integer('cap_tokens'),
    tellMe: text('tell_me').$type<TellMe>(),
    /** When the rhythm next runs the topic; null for a draft or a paused topic. */
    nextDueAt: text('next_due_at'),
    /** An on-release topic's last version seen: the one it last ran on, or recorded at its first check. */
    releaseSeen: text('release_seen'),
    /** The version the last release run started from, so its message can name the range it covers. */
    releaseFrom: text('release_from'),
    /** When an on-release topic's feed was last checked, whether or not it could be read. */
    releaseCheckedAt: text('release_checked_at'),
    /** Why the last check could not read the feed; null when it could. */
    releaseError: text('release_error'),
    /** The conversation that fills a draft. */
    chatId: text('chat_id').$type<ChatId>(),
    /** The model and effort the topic's runs launch on; null is the account's default. */
    model: text('model'),
    effort: text('effort').$type<Effort>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('research_topics_due_idx').on(t.state, t.nextDueAt)],
);

/** One finding of a filed report; its triage state and the record it made live on the row. */
export const researchFindings = sqliteTable(
  'research_findings',
  {
    id: text('id').$type<ResearchFindingId>().primaryKey(),
    runId: text('run_id')
      .$type<ResearchRunId>()
      .notNull()
      .references(() => researchRuns.id),
    position: integer('position').notNull(),
    verdict: text('verdict').$type<FindingVerdict>().notNull(),
    title: text('title').notNull(),
    lenses: text('lenses', { mode: 'json' }).$type<FindingLens[]>().notNull(),
    size: text('size').$type<FindingSize>().notNull(),
    confidence: text('confidence').$type<FindingConfidence>().notNull(),
    whatChanged: text('what_changed').notNull(),
    whereItTouches: text('where_it_touches').notNull(),
    ifYouDo: text('if_you_do').notNull(),
    ifYouDont: text('if_you_dont').notNull(),
    nextStep: text('next_step').notNull(),
    evidencePaths: text('evidence_paths', { mode: 'json' }).$type<string[]>().notNull(),
    /** The project the finding suggests work in; null when it names none. */
    projectId: text('project_id')
      .$type<ProjectId>()
      .references(() => projects.id),
    sources: text('sources', { mode: 'json' }).$type<FindingSource[]>().notNull(),
    /** A principle the run proposed for this finding, written for Keep as Principle; null when it proposed none. */
    proposedPrinciple: text('proposed_principle'),
    /** A decision the run proposed, written for Record a Decision; null when it proposed none. */
    proposedDecision: text('proposed_decision', { mode: 'json' }).$type<ProposedDecision>(),
    state: text('state').$type<FindingState>().notNull(),
    taskId: text('task_id')
      .$type<TaskId>()
      .references(() => tasks.id),
    decisionId: text('decision_id').$type<DecisionId>(),
    principleId: text('principle_id').$type<PrincipleId>(),
    chatId: text('chat_id').$type<ChatId>(),
    reopenWhen: text('reopen_when'),
    actedAt: text('acted_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('research_findings_run_idx').on(t.runId, t.position),
    index('research_findings_task_idx').on(t.taskId),
  ],
);
