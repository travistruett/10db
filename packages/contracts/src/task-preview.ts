import { z } from 'zod';
import { AppAnswer, AppBudgetAsk } from './app-resources';
import { AppOpenHow, AppPhase } from './app-target';
import { CopyId } from './local-copy';

// A task working in a separate copy can show its own running app to the builder: Try It on its card and in its
// drawer. The app is the project's copy app command's, run in the copy's folder.

/**
 * Where a task's own app stands:
 * - `none`: the task has no copy standing, or its project's copies serve no app;
 * - `stopped`: the copy stands and the project knows how to start its app, which is not answering now;
 * - `starting`: the builder asked for it and it is on its way up; `start` says how far;
 * - `running`: the copy's app answers at an address 10db knows;
 * - `waiting`: starting it waits for memory another copy's app is using.
 */
export const TaskPreviewState = {
  None: 'none',
  Stopped: 'stopped',
  Starting: 'starting',
  Running: 'running',
  Waiting: 'waiting',
} as const;
export type TaskPreviewState = (typeof TaskPreviewState)[keyof typeof TaskPreviewState];

/**
 * What starting an app is expected to take, said before the builder starts it: its memory and time, whether
 * those were measured on this project or are a default, and whether it fits the budget now.
 */
export const AppExpect = z.strictObject({
  bytes: z.int().nonnegative(),
  ms: z.int().nonnegative().nullable(),
  measured: z.boolean(),
  fits: z.boolean(),
  /** One line under the button: "About 2.1 GB · about 40 s", with "estimate" when it was not measured. */
  sentence: z.string(),
});
export type AppExpect = z.infer<typeof AppExpect>;

/** The page a task's Try It opens: its page area's name, its label and its route; the app's root (no area) when it holds none. */
export const TryItPage = z.strictObject({ area: z.string(), label: z.string(), route: z.string() });
export type TryItPage = z.infer<typeof TryItPage>;

/** How far the builder's own start of a task's app has got: the step it is on, and when it and the whole began. */
export const TaskPreviewStart = z.strictObject({
  phase: z.enum(AppPhase),
  phaseSince: z.iso.datetime(),
  since: z.iso.datetime(),
  /** The last line the step printed, with addresses and secrets masked; null when it has said nothing. */
  doing: z.string().nullable(),
});
export type TaskPreviewStart = z.infer<typeof TaskPreviewStart>;

/** Why the builder's last start of a task's app came to nothing, and the end of what it printed. */
export const TaskPreviewFailure = z.strictObject({ problem: z.string(), output: z.string() });
export type TaskPreviewFailure = z.infer<typeof TaskPreviewFailure>;

/**
 * What still answers at the address of an app that was stopped. 10db ends only what it can prove the app started, and
 * this it could not. `by` names the process, as "node (pid 812)"; null when it could not be read.
 */
export const TaskPreviewLeft = z.strictObject({ url: z.string(), by: z.string().nullable() });
export type TaskPreviewLeft = z.infer<typeof TaskPreviewLeft>;

export const TaskPreviewDto = z.strictObject({
  expect: AppExpect.nullable(),
  /** The page Try It opens. */
  page: TryItPage,
  /** Whether the app is cut from the task's committed work alone, which the card says. */
  committedOnly: z.boolean(),
  state: z.enum(TaskPreviewState),
  /** Set while the app starts or waits for memory. */
  start: TaskPreviewStart.nullable(),
  /** Where the app answers while it runs: the plain address, never a sign-in's. */
  url: z.string().nullable(),
  /** Set only while it is stopped: what the stop left answering there; null when nothing does. */
  left: TaskPreviewLeft.nullable(),
  /** Whether the builder may stop it now: a run, a review link or a picture may be using it. */
  mayStop: z.boolean(),
  /** The last start's failure, until the builder starts it again or the daemon does. */
  failure: TaskPreviewFailure.nullable(),
  /** Whether the task's own copy stands, whose code Open in Editor opens. */
  codeStands: z.boolean(),
});
export type TaskPreviewDto = z.infer<typeof TaskPreviewDto>;

/**
 * What asking for a task's preview answers: the address to open in the builder's browser, the copy's app
 * started first when it was not running. `signedIn` is true when the address is the copy's dev login's,
 * which signs the builder in at the copy's own app; false when the project has none or it failed, so the
 * plain address opens. A sign-in address carries its token and is never logged.
 */
export const TaskPreviewOpenDto = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    url: z.string().max(4096),
    signedIn: z.boolean(),
    /** The copy whose app opened: the Preview window's own sign-in and cookie store are keyed by it. */
    copyId: CopyId,
    signedOutBecause: z.string().nullable(),
    /** The page's route to open the Preview on; the app's root for a project's own app. */
    route: z.string(),
  }),
  z.strictObject({
    ok: z.literal(false),
    problem: z.string(),
    ask: AppBudgetAsk.nullable(),
    /** The builder stopped the start before it was up: nothing to report. */
    cancelled: z.literal(true).optional(),
  }),
]);
export type TaskPreviewOpenDto = z.infer<typeof TaskPreviewOpenDto>;

/** What opening a task's preview carries: the builder's answer to an ask, and where it is looked at. */
export const TaskPreviewOpenBody = z.strictObject({
  answer: AppAnswer.optional(),
  how: z.enum(AppOpenHow).optional(),
});
export type TaskPreviewOpenBody = z.infer<typeof TaskPreviewOpenBody>;

/**
 * Where a project's own app (Open the App) stands: a scratch copy of the project at its base branch, run apart
 * from every task. `none` when the project's copies serve no app; the state words are a task preview's.
 */
export const ProjectAppDto = z.strictObject({
  state: z.enum([
    TaskPreviewState.None,
    TaskPreviewState.Stopped,
    TaskPreviewState.Running,
    TaskPreviewState.Waiting,
  ]),
  expect: AppExpect.nullable(),
  baseBranch: z.string(),
});
export type ProjectAppDto = z.infer<typeof ProjectAppDto>;
