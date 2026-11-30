import { z } from 'zod';
import { ExternalLink } from './external';
import { LinearPostId, SessionId, TaskId } from './ids';

/** The moments of a task's life that the Linear reporter writes about. */
export const LinearEventKind = {
  RunStarted: 'run_started',
  Waiting: 'waiting',
  Verdict: 'verdict',
  Ended: 'ended',
  PrOpened: 'pr_opened',
  PrMerged: 'pr_merged',
  /** The work landed on its base branch with no pull request, as a Commit Directly copy does. */
  Landed: 'landed',
  /**
   * 10db's daily check of a linked issue against its task's state. It writes no comment; its detail names the
   * transition the task's state gives, and its run moves the issue only when it drifted from that.
   */
  Reconcile: 'reconcile',
} as const;
export type LinearEventKind = (typeof LinearEventKind)[keyof typeof LinearEventKind];

/** The patterns 10db itself withholds an update for, apart from the guard's secret patterns. */
export const LinearWithheldPattern = {
  /** The update's detail lacks what its post needs, such as a pull request url. */
  NothingToReport: 'nothing to report',
  /** A daily check whose run failed or was held: it is not retried, and the next day's check looks again. */
  CheckNotRun: 'check did not run',
} as const;
export type LinearWithheldPattern =
  (typeof LinearWithheldPattern)[keyof typeof LinearWithheldPattern];

export const LinearPostState = {
  Pending: 'pending',
  Recorded: 'recorded',
  Withheld: 'withheld',
  Failed: 'failed',
} as const;
export type LinearPostState = (typeof LinearPostState)[keyof typeof LinearPostState];

/** One update the reporter owes, or has made, on a task's Linear issue. */
export const LinearPostDto = z.strictObject({
  id: LinearPostId,
  taskId: TaskId,
  event: z.enum(LinearEventKind),
  attempt: z.number().int().min(1),
  /** What the event was: the verdict, the end state, the PR url, the landed base branch and commit, the Inbox card's title. */
  detail: z.record(z.string(), z.json()),
  state: z.enum(LinearPostState),
  tries: z.number().int().min(0),
  dueAt: z.iso.datetime().nullable(),
  lastError: z.string().nullable(),
  withheldPattern: z.string().nullable(),
  sessionId: SessionId.nullable(),
  commentIds: z.array(z.string()),
  statusSet: z.string().nullable(),
  attachmentUrl: z.string().nullable(),
  dismissedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  recordedAt: z.iso.datetime().nullable(),
});
export type LinearPostDto = z.infer<typeof LinearPostDto>;

/**
 * A task's Linear issue and the updates made for it. A follow-up of a linked task reports to that task's issue,
 * so its link is the source's and `followUpOf` names the source; its `posts` are its own rows only.
 */
export const TaskLinearDto = z.strictObject({
  link: ExternalLink.nullable(),
  followUpOf: z.strictObject({ id: TaskId, title: z.string() }).nullable(),
  posts: z.array(LinearPostDto),
  /** The task has no issue, is live, and its project reports to Linear: the builder can link it. */
  linkable: z.boolean().optional(),
});
export type TaskLinearDto = z.infer<typeof TaskLinearDto>;

/**
 * `POST /tasks/:taskId/linear-link`: link a task with no issue. `issue` is the key (AMP-56) or Linear url the
 * builder named; null asks 10db to find the open issue that matches the task.
 */
export const LinearLinkRequest = z.strictObject({
  issue: z.string().trim().min(1).max(2048).nullable(),
});
export type LinearLinkRequest = z.infer<typeof LinearLinkRequest>;

/** What a link request did: the task is linked to the issue, or why it is not. */
export const LinearLinkResult = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('linked'), link: ExternalLink }),
  z.strictObject({ kind: z.literal('none'), reason: z.string() }),
]);
export type LinearLinkResult = z.infer<typeof LinearLinkResult>;

/** The state changes of a task that move its linked issue's status. */
export const LinearTransition = {
  /** A run of the task started. */
  Started: 'started',
  /** The run waits on someone: the builder, a reviewer, a sign-in. */
  Waiting: 'waiting',
  /** A pull request opened: the work waits on its review. */
  Review: 'review',
  /** The work landed on its base branch: a pull request merged, or a direct commit. */
  Landed: 'landed',
  Failed: 'failed',
  Cancelled: 'cancelled',
} as const;
export type LinearTransition = (typeof LinearTransition)[keyof typeof LinearTransition];

/**
 * Where the project's convention moves the issue on one transition: a status of the issue's team, by name, and
 * a label added beside it. A null part is left as it is.
 */
export const LinearStatusStep = z.strictObject({
  state: z.string().min(1).max(200).nullable(),
  label: z.string().min(1).max(200).nullable(),
});
export type LinearStatusStep = z.infer<typeof LinearStatusStep>;

/**
 * The project's own status convention, one step per transition. A transition it leaves out takes 10db's
 * default move; a step whose parts are both null moves nothing.
 */
export const LinearStatusConvention = z.partialRecord(z.enum(LinearTransition), LinearStatusStep);
export type LinearStatusConvention = z.infer<typeof LinearStatusConvention>;

/** What reading the repository's docs for its Linear status convention came to. */
export const LinearConventionReadKind = {
  /** A doc states a convention: shown for the builder to confirm, and not used until they do. */
  Found: 'found',
  /** No convention was read; `why` says so in a plain sentence, and the builder fills the table in. */
  None: 'none',
} as const;
export type LinearConventionReadKind =
  (typeof LinearConventionReadKind)[keyof typeof LinearConventionReadKind];

/**
 * `linear-convention.<projectId>` in app_settings: the last read of the project's docs for its convention, kept
 * apart from the confirmed one in the reporter settings. `commit` is the HEAD it was read at.
 */
export const LinearConventionRead = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal(LinearConventionReadKind.Found),
    convention: LinearStatusConvention,
    /** The tracked file the convention was read from. */
    source: z.string().min(1).max(500),
    commit: z.string().min(1).max(100),
    readAt: z.iso.datetime(),
  }),
  z.strictObject({
    kind: z.literal(LinearConventionReadKind.None),
    why: z.string().min(1).max(500),
    commit: z.string().min(1).max(100).nullable(),
    readAt: z.iso.datetime(),
  }),
]);
export type LinearConventionRead = z.infer<typeof LinearConventionRead>;

/** `linear-reporter.<projectId>` in app_settings; absent reads as { on: true, note: '' }; a malformed value reads as off. */
export const LinearReporterSettings = z.strictObject({
  on: z.boolean(),
  note: z.string().max(4000),
  convention: LinearStatusConvention.optional(),
});
export type LinearReporterSettings = z.infer<typeof LinearReporterSettings>;

/** The longest comment body the reporter's agent may hand 10db for one post. */
export const MAX_COMMENT_BODY_CHARS = 10_000;

/** The type Linear gives every workflow status of a team. */
export const LinearStatusType = {
  Triage: 'triage',
  Backlog: 'backlog',
  Unstarted: 'unstarted',
  Started: 'started',
  Completed: 'completed',
  Canceled: 'canceled',
  Duplicate: 'duplicate',
} as const;
export type LinearStatusType = (typeof LinearStatusType)[keyof typeof LinearStatusType];

/**
 * One of a team's statuses, as Linear's `list_issue_statuses` shows it. Linear's MCP server lists no position
 * and no fixed order, so a status may come without one; any other key it carries (its id) is dropped. Its type
 * is any text, so a type Linear adds later reads as one 10db never moves to or from, not as a refused call.
 */
export const LinearTeamStatus = z.object({
  name: z.string().min(1).max(200),
  type: z.string().min(1).max(50),
  position: z.number().optional(),
});
export type LinearTeamStatus = z.infer<typeof LinearTeamStatus>;

/** What the reporter read from Linear so 10db can pick an update's status move. */
export const LinearIssueStatuses = z.strictObject({
  /** The issue's own status name now, from `get_issue`. */
  current: z.string().min(1).max(200),
  /** Every status of the issue's team, from `list_issue_statuses`. */
  statuses: z.array(LinearTeamStatus).min(1).max(100),
  /**
   * The names of the labels the issue has now, from `get_issue`; an empty list when it has none. Given for a
   * `reconcile` update, so a label the issue already has is not added again and counted as a change.
   */
  labels: z.array(z.string().min(1).max(200)).max(250).optional(),
});
export type LinearIssueStatuses = z.infer<typeof LinearIssueStatuses>;

/**
 * What the reporter's agent hands 10db for one owed update: the comment's body and nothing else (10db adds the
 * footer, writes the comment and records its id), or that the update has nothing to report. Exactly one of the
 * two is given; the daemon checks it, so the tool's schema stays a plain object. An update that moves the issue's
 * status by default also carries what the agent read of the issue's statuses, and 10db answers the move to make.
 */
export const ReportLinearPostInput = z.strictObject({
  postId: LinearPostId,
  body: z.string().max(MAX_COMMENT_BODY_CHARS).optional(),
  nothingToReport: z.boolean().optional(),
  status: LinearIssueStatuses.optional(),
});
export type ReportLinearPostInput = z.infer<typeof ReportLinearPostInput>;

/** How a pending row ends when 10db settles it: its comment written, or the text withheld. */
export type LinearPostOutcome =
  | {
      readonly state: 'recorded';
      readonly commentIds: readonly string[];
      readonly statusSet: string | null;
      readonly attachmentUrl: string | null;
    }
  | { readonly state: 'withheld'; readonly pattern: string };
