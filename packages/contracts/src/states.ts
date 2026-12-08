type ValueOf<T> = T[keyof T];

export const WorkstreamState = {
  Queued: 'QUEUED',
  /** A queued run the builder set aside before it ran: it keeps its batch and worktree and takes no lane. */
  Held: 'HELD',
  Starting: 'STARTING',
  Running: 'RUNNING',
  Verifying: 'VERIFYING',
  Done: 'DONE',
  WaitingHuman: 'WAITING_HUMAN',
  PausedLimit: 'PAUSED_LIMIT',
  Failed: 'FAILED',
  Cancelled: 'CANCELLED',
} as const;
export type WorkstreamState = ValueOf<typeof WorkstreamState>;

export const InboxKind = {
  Question: 'question',
  Permission: 'permission',
  Proposal: 'proposal',
  Review: 'review',
  Flag: 'flag',
  /** A finished task in a project with no gate, waiting for the builder to approve or send it back. */
  Check: 'check',
  /** A plan waiting for the builder to approve it or send it back. */
  Plan: 'plan',
  /** What the move to the playbook could not carry over for a project; the builder reads it and dismisses it. */
  PlaybookMoveReport: 'playbook_move_report',
  /** A criterion the acceptance check could not settle, on a run that shipped; the builder accepts it or sends it back. */
  Acceptance: 'acceptance',
  /** A change that hit a watchpoint set to ask, on a run that moved on; the builder looks and accepts it or sends it back. */
  Watchpoint: 'watchpoint',
  /** What a reviewer's notes through a review link ask of the builder; one card a link, growing as notes come. */
  Feedback: 'feedback',
} as const;
export type InboxKind = ValueOf<typeof InboxKind>;

export const InboxState = {
  Open: 'OPEN',
  Answered: 'ANSWERED',
  Delivering: 'DELIVERING',
  Resolved: 'RESOLVED',
  Cancelled: 'CANCELLED',
  Expired: 'EXPIRED',
} as const;
export type InboxState = ValueOf<typeof InboxState>;

export const ClaimKind = { Area: 'area', Hazard: 'hazard', Folder: 'folder' } as const;
export type ClaimKind = ValueOf<typeof ClaimKind>;

export const Provider = { Claude: 'claude', Codex: 'codex' } as const;
export type Provider = ValueOf<typeof Provider>;

export const Effort = {
  Low: 'low',
  Medium: 'medium',
  High: 'high',
  XHigh: 'xhigh',
  Max: 'max',
} as const;
export type Effort = ValueOf<typeof Effort>;

const KNOWN_EFFORTS: ReadonlySet<string> = new Set(Object.values(Effort));

/** The efforts among `values` that 10db knows, in order. An agent may report more, such as Codex's `ultra`. */
export function knownEfforts(values: readonly string[]): Effort[] {
  return values.filter((value): value is Effort => KNOWN_EFFORTS.has(value));
}

export const TaskStatus = { Open: 'open', Done: 'done', Cancelled: 'cancelled' } as const;
export type TaskStatus = ValueOf<typeof TaskStatus>;

export const BoardStatus = {
  Backlog: 'backlog',
  Ready: 'ready',
  InProgress: 'in_progress',
  /** Shipped, with its pull request open: not done until the pull request merges. */
  InReview: 'in_review',
  Blocked: 'blocked',
  Done: 'done',
} as const;
export type BoardStatus = ValueOf<typeof BoardStatus>;

export const PermissionChoice = {
  AllowOnce: 'allow_once',
  AllowWorkstream: 'allow_workstream',
  AllowProject: 'allow_project',
  /** On a chat's command-outside-the-sandbox card: this exact call again, in this turn only. */
  AllowChat: 'allow_chat',
  /** Only on a card for an approved project MCP server's tool: every tool the server listed, in this project. */
  AllowMcpServer: 'allow_mcp_server',
  /** On a limit or an escalation card: a grant every judge reads in this project from now on. */
  AlwaysInProject: 'always_in_project',
  Deny: 'deny',
} as const;
export type PermissionChoice = ValueOf<typeof PermissionChoice>;

export const Urgency = { Low: 'low', Normal: 'normal', High: 'high' } as const;
export type Urgency = ValueOf<typeof Urgency>;

export const QuestionCategory = {
  Product: 'product',
  Design: 'design',
  Engineering: 'engineering',
  Business: 'business',
  Access: 'access',
  Other: 'other',
} as const;
export type QuestionCategory = ValueOf<typeof QuestionCategory>;

/** Answers in these categories are recorded as decisions (spec §7). */
export const DECISION_CATEGORIES: readonly QuestionCategory[] = [
  QuestionCategory.Product,
  QuestionCategory.Business,
  QuestionCategory.Design,
  QuestionCategory.Engineering,
];

/**
 * The plain question each category answers and what it covers. Every picker, the lane's `ask_human`
 * description and the judge's criteria read this one table.
 */
export const QUESTION_CATEGORY_HINTS: Readonly<
  Record<QuestionCategory, { readonly hint: string; readonly covers: string }>
> = {
  [QuestionCategory.Product]: {
    hint: 'What should it do?',
    covers: "scope, behaviour, priorities, who it's for",
  },
  [QuestionCategory.Business]: {
    hint: "Is it allowed / what's the policy?",
    covers: 'pricing, legal, policy, customers, commitments',
  },
  [QuestionCategory.Design]: {
    hint: 'How should it look, feel or read?',
    covers: 'screens, flows, wording',
  },
  [QuestionCategory.Engineering]: {
    hint: 'How should it be built?',
    covers: 'architecture, libraries, trade-offs',
  },
  [QuestionCategory.Access]: {
    hint: "I need something I can't get myself",
    covers: 'keys, accounts, permissions, data, a service turned on',
  },
  [QuestionCategory.Other]: {
    hint: 'Anything else',
    covers: "everything else, and Claude Code's AskUserQuestion",
  },
};

/** Whether a drafted question waits for the builder's Send, or goes out by itself. */
export const SendMode = { Review: 'review', Auto: 'auto' } as const;
export type SendMode = ValueOf<typeof SendMode>;

/** Where a person can be reached. Slack is the only channel so far. */
export const ContactKind = { Slack: 'slack' } as const;
export type ContactKind = ValueOf<typeof ContactKind>;

export const SendState = {
  Draft: 'draft',
  Sending: 'sending',
  Sent: 'sent',
  Answered: 'answered',
  Closed: 'closed',
  Failed: 'failed',
} as const;
export type SendState = ValueOf<typeof SendState>;

/** Who chose a question card's recipients. */
export const RoutedBy = {
  Rule: 'rule',
  TriagePending: 'triage_pending',
  Judge: 'judge',
  Builder: 'builder',
} as const;
export type RoutedBy = ValueOf<typeof RoutedBy>;

export const ProposalKind = {
  NewTask: 'new_task',
  ChangeTask: 'change_task',
  Principle: 'principle',
  Note: 'note',
  /** A planner asks for its plan to be reviewed before Build: on Core work, a Plan Review step. */
  PlanReview: 'plan_review',
  /** A change to a watchpoint: only the builder's accept writes it. */
  Watchpoint: 'watchpoint',
} as const;
export type ProposalKind = ValueOf<typeof ProposalKind>;

/**
 * Who a knowledge record applies to (spec §9): the builder everywhere, one project, or one area of it.
 * Shape's `RecordScope` is this same vocabulary, so a record keeps one set of values.
 */
export const KnowledgeScope = { You: 'you', Project: 'project', Area: 'area' } as const;
export type KnowledgeScope = ValueOf<typeof KnowledgeScope>;

/** policy = must, heuristic = prefer, belief = context (spec §4). */
export const PrincipleKind = {
  Policy: 'policy',
  Heuristic: 'heuristic',
  Belief: 'belief',
} as const;
export type PrincipleKind = ValueOf<typeof PrincipleKind>;

/** What is stored; whether a confirmed principle is still current is derived on read. */
export const PrincipleStatus = {
  Proposed: 'proposed',
  Confirmed: 'confirmed',
  Retired: 'retired',
} as const;
export type PrincipleStatus = ValueOf<typeof PrincipleStatus>;

/** A record's state, derived on read and never stored (spec §4 invariants). */
export const KnowledgeState = {
  Proposed: 'proposed',
  Current: 'current',
  Superseded: 'superseded',
  Retired: 'retired',
  Withdrawn: 'withdrawn',
} as const;
export type KnowledgeState = ValueOf<typeof KnowledgeState>;

export const ProposalStatus = {
  Pending: 'pending',
  Accepted: 'accepted',
  Rejected: 'rejected',
} as const;
export type ProposalStatus = ValueOf<typeof ProposalStatus>;

/** A principle proposal card's options: accept at a scope, or reject. Stable values; the UI shows words. */
export const PrincipleVerdict = {
  AcceptProject: 'accept_project',
  AcceptYou: 'accept_you',
  AcceptArea: 'accept_area',
  Reject: 'reject',
} as const;
export type PrincipleVerdict = ValueOf<typeof PrincipleVerdict>;

/** A "review this principle?" card's options (spec §9). */
export const PrincipleReviewChoice = { Keep: 'keep', Retire: 'retire' } as const;
export type PrincipleReviewChoice = ValueOf<typeof PrincipleReviewChoice>;

export const Severity = { Info: 'info', Warn: 'warn', Error: 'error' } as const;
export type Severity = ValueOf<typeof Severity>;

export const SourceKind = {
  InboxAnswer: 'inbox_answer',
  Agent: 'agent',
  Daemon: 'daemon',
  Builder: 'builder',
  /** An answer a stakeholder gave in a Slack conversation. */
  SlackReply: 'slack_reply',
} as const;
export type SourceKind = ValueOf<typeof SourceKind>;

export const EvidenceKind = {
  Gate: 'gate',
  Agent: 'agent',
  Builder: 'builder',
  /** Retry's record that no revert of the run stands: earlier notes naming one no longer hold. */
  NoRevert: 'no_revert',
  /** A picture a lane's own browser took of the running app, kept as the run's evidence. */
  Browser: 'browser',
  /** The acceptance check's reading of each criterion of a finished run. */
  Acceptance: 'acceptance',
  /** The watchpoints a finished run's change hit, kept with their hunks. */
  Watchpoint: 'watchpoint',
  /** The suites of the project's evals a finished run's change touched, matched against the manifest as the run began. */
  EvalCoverage: 'eval_coverage',
  /** What a run's landing put on the base, what was checked and approved, and whether it is verified. */
  Landing: 'landing',
} as const;
export type EvidenceKind = ValueOf<typeof EvidenceKind>;

export const SessionMode = { Managed: 'managed', Terminal: 'terminal' } as const;
export type SessionMode = ValueOf<typeof SessionMode>;

/** When the daemon holds `caffeinate` (spec §3). */
export const KeepAwakeMode = {
  Off: 'off',
  WhileRunning: 'while_running',
  Always: 'always',
} as const;
export type KeepAwakeMode = ValueOf<typeof KeepAwakeMode>;

/** The roles a flow step can have (spec §4 `flows`). */
export const StepRole = {
  Plan: 'plan',
  PlanReview: 'plan_review',
  Implement: 'implement',
  Review: 'review',
  Qa: 'qa',
} as const;
export type StepRole = ValueOf<typeof StepRole>;

/** Roles that judge work and must give a verdict; every role but implement is read-only. */
export const REVIEW_ROLES: readonly StepRole[] = [
  StepRole.PlanReview,
  StepRole.Review,
  StepRole.Qa,
];

export const ToolAccess = { ReadOnly: 'read_only', Edit: 'edit' } as const;
export type ToolAccess = ValueOf<typeof ToolAccess>;

export const Verdict = { Approve: 'approve', Reject: 'reject' } as const;
export type Verdict = ValueOf<typeof Verdict>;

/** A skipped step never enters a plan, so there is no skipped status. */
export const StepStatus = {
  Pending: 'pending',
  Running: 'running',
  Done: 'done',
  Failed: 'failed',
} as const;
export type StepStatus = ValueOf<typeof StepStatus>;

/** Where a profile's scores come from: the AA sync, or the builder's own numbers. */
export const ProfileSource = { Aa: 'aa', Manual: 'manual' } as const;
export type ProfileSource = ValueOf<typeof ProfileSource>;

/** How a project's finished work leaves the machine (batch delivery spec §3). */
export const Delivery = { Local: 'local', PullRequest: 'pull_request' } as const;
export type Delivery = ValueOf<typeof Delivery>;

/** Where a project's tasks work: the one checkout, or a git worktree per started task. */
export const WorkspaceMode = { Shared: 'shared', Worktree: 'worktree' } as const;
export type WorkspaceMode = ValueOf<typeof WorkspaceMode>;

/** A batch's lifecycle (batch delivery spec §4). */
export const BatchState = {
  Cutting: 'CUTTING',
  Open: 'OPEN',
  Shipping: 'SHIPPING',
  Shipped: 'SHIPPED',
  Closed: 'CLOSED',
  Failed: 'FAILED',
  Abandoned: 'ABANDONED',
} as const;
export type BatchState = ValueOf<typeof BatchState>;

/** Where a shipped batch's pull request stands on GitHub; `unknown` when gh could not say. */
export const PullRequestState = {
  Open: 'open',
  Merged: 'merged',
  Closed: 'closed',
  Unknown: 'unknown',
} as const;
export type PullRequestState = ValueOf<typeof PullRequestState>;

/** A pull request's checks; `none` means the pull request has no checks at all. */
export const PullRequestChecks = {
  Pending: 'pending',
  Passing: 'passing',
  Failing: 'failing',
  None: 'none',
  Unknown: 'unknown',
} as const;
export type PullRequestChecks = ValueOf<typeof PullRequestChecks>;

/**
 * A pull request's required checks on its head (CI-decides spec §4): `none` means the base
 * requires none. A required check GitHub cancelled (bucket `cancel`) is `cancelled`, never pending:
 * nothing is running for it, and 10db runs it again once.
 */
export const RequiredChecksState = {
  Pending: 'pending',
  Cancelled: 'cancelled',
  Passing: 'passing',
  Failing: 'failing',
  None: 'none',
} as const;
export type RequiredChecksState = ValueOf<typeof RequiredChecksState>;

/**
 * Why GitHub will not merge a pull request as it is. 10db catches a `conflicts` pull request up to its
 * base; a `behind` one is moved by the landing line when its base requires up-to-date branches, and
 * waits as before on any other base. `queued` is no fault: the pull request waits in its base's merge
 * queue, where a push to its branch would take it out, so 10db pushes nothing to it.
 */
export const PullRequestMergeBlocked = {
  Conflicts: 'conflicts',
  Behind: 'behind',
  Queued: 'queued',
} as const;
export type PullRequestMergeBlocked = ValueOf<typeof PullRequestMergeBlocked>;

/**
 * Why 10db stopped fixing a pull request's failing required checks: it hit the fix limit, a fix
 * changed nothing, no failing check had a log to read, or the fix batch could not be cut.
 */
export const CiStopped = {
  Limit: 'limit',
  NoChange: 'no_change',
  NoLog: 'no_log',
  NoCut: 'no_cut',
} as const;
export type CiStopped = ValueOf<typeof CiStopped>;

/**
 * What a fix batch was made to do: answer a pull request's failing checks, or resolve its conflict
 * with the base. One head of a pull request takes one of each.
 */
export const FixBatchKind = {
  Ci: 'ci',
  Resolve: 'resolve',
} as const;
export type FixBatchKind = ValueOf<typeof FixBatchKind>;

/** Why shipping stopped; the batch's flag card carries the detail. */
export const BatchFailure = {
  WrongBranch: 'wrong_branch',
  DirtyCheckout: 'dirty_checkout',
  GateFailed: 'gate_failed',
  GateTimedOut: 'gate_timed_out',
  /** The base merge left conflicts and no task could take them to a session. */
  BaseConflict: 'base_conflict',
  /**
   * The copy's packages do not resolve what its lockfile names, even after 10db installed again: the
   * shipping gate did not run, and nothing the batch's code did is counted against it.
   */
  InstallBroken: 'install_broken',
  PushRejected: 'push_rejected',
  GhUnavailable: 'gh_unavailable',
  Network: 'network',
  /** A landing that may have written the builder's folder ended without an answer: look before retrying. */
  InterruptedLanding: 'interrupted_landing',
  /** The copy's work changed a lockfile, which a copy never lands. */
  LockfileInCopy: 'lockfile_in_copy',
  /** The gate changed the copy's head or tree while it ran (a formatter writing files, say), so its pass counts for nothing. */
  GateChangedCopy: 'gate_changed_copy',
  /** The project's git filters would rewrite files the landing writes. */
  GitFilters: 'git_filters',
} as const;
export type BatchFailure = ValueOf<typeof BatchFailure>;

/** Why a workstream failed; `failureReason` holds the detail. Null on a row failed before kinds were kept. */
export const WorkstreamFailure = {
  /** A step's session ended without calling complete_step. */
  NoResult: 'no_result',
  /** The gate failed on every fix attempt. */
  GateFailed: 'gate_failed',
  /** The session crashed too often, could not start, or recovery gave up on it. */
  SessionFailed: 'session_failed',
  /**
   * The session ran, said through report_blocked that the step can't do its job, and stopped; the
   * failure reason is its own; the calls 10db skipped in the run are on the failed card's detail.
   */
  Blocked: 'blocked',
  /** Sessions kept handing off on their context without changing a file or committing, even with room raised once. */
  HandoffLoop: 'handoff_loop',
  /** The step ran out of fix attempts: uncommitted changes, merge conflicts or the builder's send-backs. */
  RetryLimit: 'retry_limit',
  /** A reviewer rejected the work with no fix attempt left. */
  RejectedAtLimit: 'rejected_at_limit',
  /**
   * A reviewer rejected the work with no fix attempt left, and the run made no commits: there is
   * nothing to ship, so the run fails with the blocker named instead of ending Done.
   */
  NothingBuilt: 'nothing_built',
  /**
   * The copy's packages do not resolve what its lockfile names, even after 10db installed again: no
   * gate ran, and no attempt of the task's code was counted.
   */
  InstallBroken: 'install_broken',
  /**
   * As `InstallBroken`, but 10db found no trustworthy pnpm, so it ran no install and a Retry meets the
   * same refusal until the builder fixes pnpm.
   */
  NoPnpm: 'no_pnpm',
  /**
   * A Your-folder run of a Commit Directly project passed its checks, but its lane branch could not
   * land on the base (Your folder was on another branch, or the base moved under the landing):
   * nothing reached the base, and the work stays on the lane branch.
   */
  LandingRefused: 'landing_refused',
  /**
   * 10db couldn't bring the batch's base into its branch, and the run can't go on without it: a claim
   * it needs waits on a conflict git can't lay out as markers for a session (a file one side deleted,
   * a binary, a lockfile), or the run waited on a prerequisite whose work only the base holds. The run
   * stops once, saying what is in the way, instead of repeating its rounds or starting without it.
   */
  BaseNotMerged: 'base_not_merged',
} as const;
export type WorkstreamFailure = ValueOf<typeof WorkstreamFailure>;

/** A goal's lifecycle (goals spec §6). Phase 1 writes only `draft`. */
export const GoalState = {
  Draft: 'draft',
  Running: 'running',
  Waiting: 'waiting',
  Paused: 'paused',
  Done: 'done',
  Cancelled: 'cancelled',
} as const;
export type GoalState = ValueOf<typeof GoalState>;

/** How a goal criterion is proven (goals spec §5). */
export const CriterionCheck = {
  Task: 'task',
  Merged: 'merged',
  Command: 'command',
  Accept: 'accept',
} as const;
export type CriterionCheck = ValueOf<typeof CriterionCheck>;

export const CriterionState = { Unproven: 'unproven', Proven: 'proven' } as const;
export type CriterionState = ValueOf<typeof CriterionState>;

/**
 * What Factory's one line says about a goal or the Ungrouped group (goals spec §8). The daemon
 * derives it from the first match in this order.
 */
export const GoalStatus = {
  Failed: 'failed',
  WaitingOnYou: 'waiting_on_you',
  WaitingOnSomeone: 'waiting_on_someone',
  Paused: 'paused',
  Running: 'running',
  /** Nothing is running, and an open task has started and waits in the queue for a lane. */
  Queued: 'queued',
  /** Every task is done but a pull request is still open. */
  Shipping: 'shipping',
  /** Some task has made progress, and nothing is running or queued. */
  Idle: 'idle',
  /** No task in the goal has ever run. */
  NotStarted: 'not_started',
  Done: 'done',
} as const;
export type GoalStatus = ValueOf<typeof GoalStatus>;

/**
 * How a base branch makes pull requests land, read from its rulesets and branch protection: through
 * GitHub's merge queue, one at a time because it requires branches to be up to date, or with neither.
 * `unknown` while it has not been read or the rules can't be.
 */
export const LandingProtection = {
  MergeQueue: 'merge_queue',
  UpToDate: 'up_to_date',
  None: 'none',
  Unknown: 'unknown',
} as const;
export type LandingProtection = ValueOf<typeof LandingProtection>;
