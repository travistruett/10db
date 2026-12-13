import { z } from 'zod';
import { ProjectId, TaskId } from './ids';
import { StoryFailure } from './page-story';
import { PageAnswer } from './steps';
import { PictureVerdict } from './task-screens';

// What the 10db-task skill's `pictures <taskId>` reads of one task (`GET /tasks/:taskId/picture-summary`): the
// pictures it recorded, the verdict stored for its newest after, and what its after can still expect now. Only
// counts, fixed categories, typed IDs and times: no route, title, reason, note, file or address ever leaves.

const Timestamp = z.iso.datetime();

type ValueOf<T> = T[keyof T];

/**
 * Why a task's after stands as it does now, one per branch of the daemon's `Pictures.outlook`. A closed set:
 * the daemon never reads a reason's words to choose one, and `not_known` is what is left when nothing it still
 * holds says why (its memory of a failed capture is gone after a restart).
 */
export const OutlookCause = {
  NoAppAddress: 'no_app_address',
  AwaitingRoom: 'awaiting_room',
  CaptureQueued: 'capture_queued',
  VerdictPending: 'verdict_pending',
  AfterRecorded: 'after_recorded',
  NamesNoPage: 'names_no_page',
  CaptureFailed: 'capture_failed',
  /** The task's own copy app was refused for memory and no wait for room is left. */
  MemoryRefused: 'memory_refused',
  CopyNotPictured: 'copy_not_pictured',
  LocalCopyUnshipped: 'local_copy_unshipped',
  ProjectSignInFailing: 'project_sign_in_failing',
  BrowserUnavailable: 'browser_unavailable',
  CaptureNotTaken: 'capture_not_taken',
  NotKnown: 'not_known',
} as const;
export type OutlookCause = ValueOf<typeof OutlookCause>;

/** Causes that are the project's or the Mac's state now, not anything this task's capture recorded. */
export const OUTLOOK_CAUSE_PROJECT_WIDE: readonly OutlookCause[] = [
  OutlookCause.NoAppAddress,
  OutlookCause.ProjectSignInFailing,
  OutlookCause.BrowserUnavailable,
];

/**
 * What the after can expect now: `none` (nothing is owed), `wait` (a capture or its verdict is under way),
 * `later` (a local copy's change has not landed) or `skipped` (no picture will be taken).
 */
export const OutlookState = {
  None: 'none',
  Wait: 'wait',
  Later: 'later',
  Skipped: 'skipped',
} as const;
export type OutlookState = ValueOf<typeof OutlookState>;

/**
 * A route's replayed story in the stored verdict: `not_recorded` (the verdict predates stories), `none` (the
 * route had none), `shown` (it was replayed) or `failed` (a step stopped it).
 */
export const RouteStoryState = {
  NotRecorded: 'not_recorded',
  None: 'none',
  Shown: 'shown',
  Failed: 'failed',
} as const;
export type RouteStoryState = ValueOf<typeof RouteStoryState>;

/**
 * Where the task's verdict stands: `none` (no after is kept), `pending` (its newest after has no verdict yet),
 * `legacy_unjudged` (its newest after predates verdicts, so it was never compared) or `current` (the verdict
 * was made for its newest after).
 */
export const PictureSummaryVerdictState = {
  None: 'none',
  Pending: 'pending',
  LegacyUnjudged: 'legacy_unjudged',
  Current: 'current',
} as const;
export type PictureSummaryVerdictState = ValueOf<typeof PictureSummaryVerdictState>;

/** What the summary does not prove, said in every answer. */
export const PICTURE_SUMMARY_LIMITATIONS = [
  'evidence_spans_task_runs',
  'replay_file_not_proven',
  'delivery_not_proven',
  'outlook_is_present_not_history',
  'failure_causes_lost_on_restart',
] as const;

const Count = z.int().min(0);

/** One route of the stored verdict, without its route, look, pictures or reason. */
export const PictureSummaryRoute = z.strictObject({
  verdict: z.enum(PictureVerdict),
  story: z.enum(RouteStoryState),
  /** Why the replay stopped; null unless `failed`, and null there when none was kept. */
  failure: z.enum(StoryFailure).nullable(),
  failedStep: z.int().min(1).nullable(),
});
export type PictureSummaryRoute = z.infer<typeof PictureSummaryRoute>;

export const PictureSummaryVerdict = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal(PictureSummaryVerdictState.None) }),
  z.strictObject({ state: z.literal(PictureSummaryVerdictState.Pending) }),
  z.strictObject({ state: z.literal(PictureSummaryVerdictState.LegacyUnjudged) }),
  z.strictObject({
    state: z.literal(PictureSummaryVerdictState.Current),
    computedAt: Timestamp,
    counts: z.strictObject({ same: Count, changed: Count, after_only: Count, unsettled: Count }),
    routes: z.array(PictureSummaryRoute),
  }),
]);
export type PictureSummaryVerdict = z.infer<typeof PictureSummaryVerdict>;

export const TaskPictureSummary = z.strictObject({
  format: z.literal(1),
  taskId: TaskId,
  projectId: ProjectId,
  readAt: Timestamp,
  /** What the task kept, across all its runs. */
  recorded: z.strictObject({
    /** Kept (unpruned) befores and afters, settled or not. */
    befores: Count,
    afters: Count,
    /** Routes its latest run reported to picture; null with no run. */
    reportedRoutes: Count.nullable(),
    /** What its latest run's finished QA step said in place of a story; null when it said nothing. */
    qaAnswer: z.enum(PageAnswer).nullable(),
  }),
  verdict: PictureSummaryVerdict,
  /** What the after can expect now; never a history of what happened to an earlier capture. */
  outlook: z.strictObject({
    state: z.enum(OutlookState),
    cause: z.enum(OutlookCause),
    projectWide: z.boolean(),
  }),
  limitations: z.tuple([
    z.literal(PICTURE_SUMMARY_LIMITATIONS[0]),
    z.literal(PICTURE_SUMMARY_LIMITATIONS[1]),
    z.literal(PICTURE_SUMMARY_LIMITATIONS[2]),
    z.literal(PICTURE_SUMMARY_LIMITATIONS[3]),
    z.literal(PICTURE_SUMMARY_LIMITATIONS[4]),
  ]),
});
export type TaskPictureSummary = z.infer<typeof TaskPictureSummary>;
