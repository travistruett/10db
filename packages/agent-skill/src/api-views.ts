import {
  BatchDto,
  ExternalLink,
  InboxKind,
  InboxOption,
  InboxState,
  Notice,
  QueueWait,
  StepResult,
  StepRole,
  StepStatus,
  Verdict,
  WorkstreamStep,
  WorkstreamSummaryDto,
} from '@10db/contracts';
import { z } from 'zod';

// The parts of the daemon's answers the commands read. Fields a command only passes on are `unknown`.

export const HazardView = z.looseObject({
  name: z.string(),
  globs: z.array(z.string()),
  commands: z.array(z.string()),
  scope: z.string().optional(),
});
export type HazardView = z.infer<typeof HazardView>;

export const ProjectView = z.looseObject({
  id: z.string(),
  name: z.string(),
  repoPath: z.string(),
  areas: z.array(
    z.looseObject({
      name: z.string(),
      globs: z.array(z.string()),
      catchAll: z.boolean().optional(),
    }),
  ),
  defaultRigor: z.unknown(),
  flakeQuarantineAfter: z.unknown(),
  gateCommand: z.unknown(),
  changedCheckCommand: z.unknown(),
  precheckCommand: z.unknown(),
  delivery: z.string(),
  baseBranch: z.string(),
  landing: z.string(),
  landingBranch: z.string().nullable(),
  prTitlePrefix: z.unknown(),
  accountId: z.string().nullable(),
  fallbackAccountId: z.string().nullable(),
  maxLanes: z.unknown(),
  workspaceMode: z.unknown(),
  sandboxLoopback: z.unknown(),
  sandboxDocker: z.unknown(),
  hazards: z.array(HazardView),
  // Older daemons send none.
  authoringPrompts: z.array(z.object({ line: z.string() })).default([]),
});
export type ProjectView = z.infer<typeof ProjectView>;

export const TaskView = z.looseObject({
  id: z.string(),
  title: z.string(),
  status: z.string().optional(),
  boardStatus: z.string().optional(),
  boardColumnId: z.string().nullable().optional(),
  // The project's task list leaves out what a task has none of (no dependencies) and, for a task done and
  // merged, its rigor and kinds; only open tasks are shown, and those carry them.
  dependsOn: z.array(z.string()).default([]),
  rigor: z.unknown().optional(),
  effectiveRigor: z.unknown().optional(),
  kinds: z.array(z.object({ key: z.string() })).default([]),
});
export type TaskView = z.infer<typeof TaskView>;

const LinkedRow = z.object({
  id: z.string(),
  title: z.string(),
  // Absent for a task no Linear issue is linked to.
  external: ExternalLink.optional(),
  /** The task's latest run; absent when it has none. */
  workstreamId: z.string().optional(),
  dependsOn: z.array(z.string()).default([]),
  unmetDependencies: z
    .array(z.object({ taskId: z.string(), title: z.string(), hold: z.string() }))
    .default([]),
  boardColumnId: z.string().nullable().optional(),
});

/**
 * What `linked` reads of a row of the task list. A row marked `settled` is done and merged, and names no
 * status or column; every other row names both.
 */
export const LinkedTaskView = z.union([
  LinkedRow.extend({ settled: z.literal(true) }),
  LinkedRow.extend({
    settled: z.literal(false).optional(),
    status: z.string(),
    boardStatus: z.string(),
  }),
]);
export type LinkedTaskView = z.infer<typeof LinkedTaskView>;

/** One task read whole (`GET /tasks/:taskId`): what finds its project. */
export const TaskOwnerView = z.looseObject({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
});
export type TaskOwnerView = z.infer<typeof TaskOwnerView>;

export const KindView = z.object({
  key: z.string(),
  label: z.unknown(),
  description: z.unknown(),
  minimumRigor: z.unknown(),
});
export type KindView = z.infer<typeof KindView>;

export const AccountView = z.looseObject({
  id: z.string(),
  label: z.string(),
  kind: z.unknown(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

/** A task, batch, card or workstream the daemon answers an action with. */
export const ActedOn = z.looseObject({
  id: z.string(),
  title: z.string(),
  state: z.string().optional(),
  status: z.string().optional(),
  boardStatus: z.string().optional(),
});

/** A task closed or removed, with the tasks released from waiting on it. */
export const ReleasedOn = ActedOn.extend({
  released: z.array(z.object({ id: z.string(), title: z.string() })).default([]),
});

export const AttachedView = z.looseObject({
  id: z.string(),
  name: z.string(),
  size: z.number(),
  description: z.string(),
});

/** All `task` reads of a task. It prints each but the column, which it only says is one of its own or not. */
export const TaskDetailView = z.object({
  id: z.string(),
  projectId: z.string(),
  status: z.string(),
  boardStatus: z.string(),
  boardColumnId: z.string().nullable().optional(),
  title: z.string(),
  why: z.string(),
  description: z.string(),
  acceptanceCriteria: z.array(z.string()),
  areas: z.array(z.string()),
  dependsOn: z.array(z.string()),
  // The Linear issue the task was made from; null for a task made by hand.
  external: ExternalLink.nullable().default(null),
});

/**
 * What the Inbox commands read of a card. `detail` is read for the few things the commands name and is
 * never printed; a card's sessions, people and answer are not read at all.
 */
export const InboxCardView = z.object({
  id: z.string(),
  projectId: z.string(),
  kind: z.enum(InboxKind),
  state: z.enum(InboxState),
  category: z.string(),
  urgency: z.string(),
  title: z.string(),
  body: z.string(),
  recommendation: z.string().nullable(),
  options: z.array(InboxOption),
  detail: z.record(z.string(), z.json()).nullable(),
  targets: z.array(z.object({ workstreamId: z.string() })),
});
export type InboxCardView = z.infer<typeof InboxCardView>;

export const StartedView = z.object({ id: z.string() }).nullable();
export const HeldView = z.object({ state: z.string() });
export const JoinedBatches = z.array(z.object({ id: z.string(), state: z.string() }));
export const RunNextView = z.object({ waitingOn: z.array(z.unknown()).optional() }).nullable();
export const BoardColumnView = z.object({ id: z.string(), name: z.string() });
export const SavedQuarantine = z.object({ flakeQuarantineAfter: z.int().nullable() });
export const SavedHazards = z.object({ hazards: z.array(z.unknown()) });
export const Adopted = z.looseObject({ id: z.string(), title: z.string() });
export const Imported = z.looseObject({ created: z.boolean(), shapeId: z.string() });

/** A goal row of `GET /projects/:id/goals`, as far as `context` and the goal list read it. */
export const GoalListView = z.looseObject({
  goals: z.array(
    z.looseObject({
      goal: z.looseObject({ id: z.string(), title: z.string() }),
      digest: z.looseObject({
        status: z.string(),
        progress: z.looseObject({ total: z.number(), merged: z.number(), inReview: z.number() }),
      }),
    }),
  ),
});
export type GoalListView = z.infer<typeof GoalListView>;

/**
 * A run as `GET /workstreams` and `GET /workstreams/:id` answer. The list leaves out a run's steps (a read
 * of one run has them), so `steps` defaults to none.
 */
export const WorkstreamView = z.looseObject({
  id: z.string(),
  taskId: z.string(),
  taskTitle: z.string(),
  projectId: z.string(),
  batchId: z.string().nullable().default(null),
  state: z.string(),
  attempt: z.number().default(1),
  stepIndex: z.number().default(0),
  steps: z.array(z.looseObject({ role: z.string(), status: z.string() })).default([]),
  failureKind: z.string().nullable().default(null),
  failureReason: z.string().nullable().default(null),
  wait: z.looseObject({ kind: z.string(), line: z.string() }).nullable().default(null),
  notice: z.looseObject({ line: z.string() }).nullable().default(null),
  pausedUntil: z.string().nullable().default(null),
  lastActivityAt: z.string().nullable().default(null),
});
export type WorkstreamView = z.infer<typeof WorkstreamView>;

/**
 * All `batch --runs` reads of a run of `GET /workstreams`: the daemon's own shape, so a row with a field
 * missing or a malformed ID is refused rather than filled in.
 */
export const BatchRunView = WorkstreamSummaryDto.pick({
  id: true,
  taskId: true,
  taskTitle: true,
  projectId: true,
  batchId: true,
  state: true,
  attempt: true,
  stepIndex: true,
  wait: true,
  notice: true,
  pausedUntil: true,
  lastActivityAt: true,
  createdAt: true,
  updatedAt: true,
});

/**
 * All `workstream --wait` reads of a run of `GET /workstreams/:id`: the daemon's own shape, with no
 * defaults, so a reply missing what says whether the run waits is refused rather than read as no wait.
 */
export const WaitRunView = WorkstreamSummaryDto.pick({
  id: true,
  taskId: true,
  projectId: true,
  batchId: true,
  state: true,
  pausedUntil: true,
}).extend({
  wait: QueueWait.nullable(),
  notice: Notice.pick({ tone: true, line: true }).nullable(),
});

/**
 * All `workstream --implementation` reads of a run of `GET /workstreams/:id`: the daemon's own shape, with no
 * defaults, so a reply missing what dates a report or records a plan is refused rather than read as no
 * report, a current one or no plan. A step's `result` only says whether a plan is recorded.
 */
export const ImplementationRunView = WorkstreamSummaryDto.pick({
  id: true,
  taskId: true,
  projectId: true,
  batchId: true,
  state: true,
}).extend({
  steps: z.array(
    WorkstreamStep.pick({
      role: true,
      personaName: true,
      attempts: true,
      startedAt: true,
      report: true,
      plansFirst: true,
    }).extend({ result: StepResult.pick({ summary: true, at: true }).nullable() }),
  ),
});

/**
 * All `workstream --review-note` reads of a step's result. A summary is the one text it can print; `followUps`
 * only says whether a rejection's blockers were filed, and no task or title of theirs is held.
 */
const ReviewNoteResultView = StepResult.pick({
  summary: true,
  verdict: true,
  at: true,
  head: true,
}).extend({ followUps: z.array(z.object({})).optional() });

/**
 * All `workstream --review-note` reads of a run of `GET /workstreams/:id`: the daemon's own shape, with no
 * defaults, so a reply missing what picks or dates a review is refused rather than read as another review or
 * none.
 */
export const ReviewNoteRunView = WorkstreamSummaryDto.pick({
  id: true,
  taskId: true,
  projectId: true,
  batchId: true,
  state: true,
}).extend({
  steps: z.array(
    WorkstreamStep.pick({ role: true, status: true, startedAt: true }).extend({
      shippedAtLimit: z.object({}).optional(),
      result: ReviewNoteResultView.nullable(),
      earlier: z.array(ReviewNoteResultView),
    }),
  ),
});

/**
 * All `workstream --review` reads of a step's result, and so all it can print: never the session that
 * recorded it or its summary. A key that is absent was not recorded.
 */
const ReviewResultView = z.object({
  verdict: z.enum(Verdict).nullable(),
  at: z.iso.datetime(),
  head: z.string().optional(),
  findings: z
    .array(
      z.object({
        blocking: z.boolean(),
        location: z.string().nullable().default(null),
        text: z.string(),
      }),
    )
    .optional(),
  followUps: z.array(z.object({ taskId: z.string(), title: z.string() })).optional(),
});

const ReviewStepView = z.object({
  role: z.enum(StepRole),
  status: z.enum(StepStatus),
  startedAt: z.iso.datetime().nullable().default(null),
  shippedAtLimit: z.object({}).optional(),
  result: ReviewResultView.nullable(),
  earlier: z.array(ReviewResultView).default([]),
});

/** A run as `workstream --review` takes it, with what its steps recorded. */
export const ReviewedRunView = WorkstreamView.extend({ steps: z.array(ReviewStepView) });
export type ReviewedRunView = z.infer<typeof ReviewedRunView>;

/** A batch of `GET /projects/:id/batches`. */
export const BatchView = z.looseObject({
  id: z.string(),
  title: z.string(),
  state: z.string(),
  branch: z.string().nullable().default(null),
  prUrl: z.string().nullable().default(null),
  failure: z.string().nullable().default(null),
  ciStopped: z.string().nullable().default(null),
  notices: z.array(z.looseObject({ line: z.string() })).default([]),
});

/**
 * All `overview` and `batch` read of a batch, and so all they can print: the daemon's own shape, so an
 * older row gets the same defaults, without the worktree and log paths.
 */
export const BatchStateView = BatchDto.pick({
  id: true,
  title: true,
  state: true,
  branch: true,
  baseBranch: true,
  prUrl: true,
  pr: true,
  prRequired: true,
  prMergeBlocked: true,
  landingProtection: true,
  landingInLine: true,
  ciFixOf: true,
  ciFixHead: true,
  ciStopped: true,
  failure: true,
  notices: true,
  createdAt: true,
  updatedAt: true,
});
export type BatchStateView = z.infer<typeof BatchStateView>;

/** What `batch --runs` reads of a batch: it also says whose it is, so no join takes another project's. */
export const OwnedBatchView = BatchStateView.extend({ projectId: BatchDto.shape.projectId });

/** What `GET /status` answers: the holds shown now and how busy the Mac is. */
export const StatusView = z.looseObject({
  lines: z
    .array(
      z.looseObject({
        key: z.string().default(''),
        kind: z.string(),
        label: z.string(),
        line: z.string(),
        details: z.string().default(''),
        busiest: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  busy: z
    .looseObject({
      level: z.number(),
      holding: z.boolean(),
      busiest: z.array(z.string()).default([]),
    })
    .nullable()
    .default(null),
});
export type StatusView = z.infer<typeof StatusView>;

/** What `GET /admission` answers: what holds new lanes and the readings behind it. */
export const AdmissionView = z.looseObject({
  holds: z.array(z.looseObject({ kind: z.string(), line: z.string() })).default([]),
  freeBytes: z.number().nullable().default(null),
  diskFloorBytes: z.number().nullable().default(null),
  lanesRunning: z.number().nullable().default(null),
  machineLaneCap: z.number().nullable().default(null),
  /** An update holds new work. Null from a host too old to say, so unknown rather than no. */
  updateHold: z.boolean().nullable().default(null),
});

/** Who may run an action. */
export const ActionWho = {
  Agent: 'agent',
  Partly: 'partly',
  AskFirst: 'ask_first',
  Builder: 'builder',
  Window: 'window',
} as const;

/** One line of `GET /actions`. */
export const ActionItemView = z.object({
  name: z.string(),
  says: z.string(),
  who: z.enum(ActionWho),
  reads: z.boolean(),
  /** Why it is the builder's; null when it isn't. */
  because: z.string().nullable(),
});
export type ActionItemView = z.infer<typeof ActionItemView>;

export const ActionListView = z.object({
  format: z.literal(1),
  actions: z.array(ActionItemView),
});

const JsonSchemaView = z.record(z.string(), z.unknown());

/** What `GET /actions/:name` answers: one action, with the schemas its route reads its body and query with. */
export const ActionView = ActionItemView.extend({
  method: z.string(),
  path: z.string(),
  params: z.array(z.string()),
  yours: z.string().nullable(),
  dryRun: z.boolean(),
  trims: z.string().nullable(),
  body: z
    .object({
      kind: z.enum(['json', 'form', 'file']),
      schema: JsonSchemaView.nullable(),
      files: z.array(z.string()),
    })
    .nullable(),
  query: JsonSchemaView.nullable(),
});
export type ActionView = z.infer<typeof ActionView>;
