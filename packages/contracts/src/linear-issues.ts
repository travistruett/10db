import { z } from 'zod';
import { TaskId } from './ids';

/** The most open issues one list carries; past it `truncated` is true. */
export const LINEAR_ISSUE_LIST_MAX = 2000;

/** The most issues one import takes. */
export const LINEAR_IMPORT_MAX = 500;

const Named = z.strictObject({ id: z.string().min(1), name: z.string() });

/** One open Linear issue as the import list shows it, read with the project's key. */
export const LinearIssueRow = z.strictObject({
  /** Linear's own id; an import names issues by it. */
  id: z.string().min(1),
  /** The readable key, such as AMP-120. */
  key: z.string().min(1),
  title: z.string(),
  url: z.url({ protocol: /^https$/ }),
  status: z.strictObject({ name: z.string(), type: z.string() }),
  labels: z.array(z.string()),
  project: Named.nullable(),
  milestone: Named.nullable(),
  parentKey: z.string().nullable(),
  /** Open sub-issues, counted up to a cap: `subIssuesMore` says there are more. */
  openSubIssues: z.int().nonnegative(),
  subIssuesMore: z.boolean(),
  assignee: Named.nullable(),
  /** The assignee is the person the project's key belongs to. */
  assignedToKeyOwner: z.boolean(),
  /** Keys of the open issues that block this one. */
  blockedBy: z.array(z.string()),
  /** The task this issue already is in the project. */
  taskId: TaskId.nullable(),
  /** What the issue's own words say about why, or empty. */
  why: z.string(),
  /** What the issue's own words say it is done when, or none. */
  criteria: z.array(z.string()),
  createdAt: z.string(),
});
export type LinearIssueRow = z.infer<typeof LinearIssueRow>;

/** The open issues the project's key sees, newest first. */
export const LinearIssuesDto = z.strictObject({
  issues: z.array(LinearIssueRow),
  /** More open issues exist than the list carries, or Linear did not answer for all of them in time. */
  truncated: z.boolean(),
  /** What cut the list short: the list's own size, Linear's rate limit, or Linear not answering in time; null when whole. */
  cutBy: z.enum(['count', 'rate', 'time']).nullable(),
  workspaceName: z.string(),
  keyOwnerName: z.string(),
});
export type LinearIssuesDto = z.infer<typeof LinearIssuesDto>;

/** Why an issue was not imported. */
export const LinearSkipReason = {
  /** A live task in this project already is the issue. */
  AlreadyTask: 'already_task',
  /** The issue is done or cancelled in Linear. */
  Closed: 'closed',
  /** Linear no longer returns the issue to this key. */
  Gone: 'gone',
  /** The issue says nothing about when it is done and the builder gave nothing. */
  NoCriteria: 'no_criteria',
  /** What the builder typed only names a process (tests pass), which says nothing about when the work is done. */
  ProcessOnly: 'process_only',
  /** The issue's text cannot become a task as it stands, for example a field is over its limit. */
  Unusable: 'unusable',
} as const;
export type LinearSkipReason = (typeof LinearSkipReason)[keyof typeof LinearSkipReason];

export const LinearImportRequest = z.strictObject({
  issues: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        /** The builder's own criteria for an issue that names none. */
        criteria: z.array(z.string().trim().min(1)).min(1).optional(),
      }),
    )
    .min(1)
    .max(LINEAR_IMPORT_MAX),
  /** Park the tasks in the project's Icebox so Auto-start leaves them until the builder moves them. */
  park: z.boolean(),
});
export type LinearImportRequest = z.infer<typeof LinearImportRequest>;

export const LinearImportResult = z.strictObject({
  created: z.array(z.strictObject({ taskId: TaskId, key: z.string(), title: z.string() })),
  skipped: z.array(
    z.strictObject({
      id: z.string(),
      key: z.string().nullable(),
      reason: z.enum(LinearSkipReason),
      /** The task that already is the issue. */
      taskId: TaskId.nullable(),
    }),
  ),
  /** A blocker left out because it would close a cycle among the imported tasks: `key` would wait on `blockedBy`. */
  leftOutEdges: z.array(z.strictObject({ key: z.string(), blockedBy: z.string() })),
  /** A blocker that is not a task here: `key` also waits on `blockedBy` in Linear, which Auto-start honours. */
  waitsOutside: z.array(z.strictObject({ key: z.string(), blockedBy: z.string() })),
  /** The column the tasks were parked in, or null when they are on the board to start. */
  parkedIn: z.string().nullable(),
});
export type LinearImportResult = z.infer<typeof LinearImportResult>;

export const LinearImportUndoRequest = z.strictObject({
  taskIds: z.array(TaskId).min(1).max(LINEAR_IMPORT_MAX),
});
export type LinearImportUndoRequest = z.infer<typeof LinearImportUndoRequest>;

export const LinearImportUndoResult = z.strictObject({
  removed: z.array(TaskId),
  kept: z.array(
    z.strictObject({ taskId: TaskId, reason: z.enum(['started', 'waited_on', 'not_open']) }),
  ),
});
export type LinearImportUndoResult = z.infer<typeof LinearImportUndoResult>;

/** Plan With These: the issues the Plan session is opened with; none opens today's chat. */
export const LinearPlanImportRequest = z.strictObject({
  issueIds: z.array(z.string().min(1)).max(LINEAR_IMPORT_MAX).optional(),
});
export type LinearPlanImportRequest = z.infer<typeof LinearPlanImportRequest>;
