import { z } from 'zod';
import { TaskId } from './ids';
import { CopyId } from './local-copy';
import { AppTarget, AppOpenHow, NotesTo } from './app-target';

// What running copy apps cost and what the builder is asked when one more does not fit. The shapes are fixed
// here so a reader of the running apps and of an ask is written once; the runtime fills them in as it measures.

type ValueOf<T> = T[keyof T];

/** Why a running app is not stopped for the budget or for idleness. */
export const StopRefusal = {
  Pass: 'pass',
  Preview: 'preview',
  LiveRun: 'live_run',
  Leased: 'leased',
  Share: 'share',
} as const;
export type StopRefusal = ValueOf<typeof StopRefusal>;

export const RunningApp = z.object({
  target: AppTarget,
  copyId: CopyId,
  label: z.string(),
  bytes: z.int().nonnegative().nullable(),
  idleMs: z.int().nonnegative(),
  openedIn: z.enum(AppOpenHow).nullable(),
  refusesStop: z.enum(StopRefusal).nullable(),
});
export type RunningApp = z.infer<typeof RunningApp>;

export const AppCost = z.object({
  coldBytes: z.int().nullable(),
  warmBytes: z.int().nullable(),
  coldContainerBytes: z.int().nullable(),
  warmContainerBytes: z.int().nullable(),
  coldMs: z.int().nullable(),
  warmMs: z.int().nullable(),
});
export type AppCost = z.infer<typeof AppCost>;

export const AppStartChoice = {
  StopIdlest: 'stop_idlest',
  StopApp: 'stop_app',
  Wait: 'wait',
  StartAnyway: 'start_anyway',
  Cancel: 'cancel',
} as const;
export type AppStartChoice = ValueOf<typeof AppStartChoice>;

export const AppBudgetAsk = z.object({
  needBytes: z.int(),
  inUseBytes: z.int(),
  budgetBytes: z.int(),
  sentence: z.string(),
  options: z.array(
    z.object({
      choice: z.enum(AppStartChoice),
      stops: AppTarget.nullable(),
      label: z.string(),
    }),
  ),
});
export type AppBudgetAsk = z.infer<typeof AppBudgetAsk>;

/** What the builder answers an ask with: the choice, and the app to stop when it names one. */
export const AppAnswer = z.object({ choice: z.enum(AppStartChoice), stops: AppTarget.nullable() });
export type AppAnswer = z.infer<typeof AppAnswer>;

/** What a request that may start an app carries when it answers an ask. */
export const AppAnswerBody = z.strictObject({ answer: AppAnswer.optional() });
export type AppAnswerBody = z.infer<typeof AppAnswerBody>;

/** `POST /app-runtime/stop`: the running app the builder stops. */
export const AppStopBody = z.strictObject({ target: AppTarget });
export type AppStopBody = z.infer<typeof AppStopBody>;

/** The copies whose apps a Preview window shows now (`POST /app-runtime/seen`). */
export const AppSeenBody = z.object({ copyIds: z.array(CopyId).max(100) });
export type AppSeenBody = z.infer<typeof AppSeenBody>;

/** Why a pass's copy waits before its app starts. */
export const PassCopyWaitKind = {
  CutQueue: 'cut_queue',
  Localhost: 'localhost',
  Memory: 'memory',
  /** The pass's app waits for 10db to work out the project's app (a proof, a commit, or a repair). */
  WorkItOut: 'work_it_out',
} as const;
export type PassCopyWaitKind = ValueOf<typeof PassCopyWaitKind>;

/** What a pass's copy waits for, since when, and the question the builder answers when it is memory. */
export const PassCopyWait = z.object({
  kind: z.enum(PassCopyWaitKind),
  since: z.iso.datetime(),
  ask: AppBudgetAsk.nullable(),
});
export type PassCopyWait = z.infer<typeof PassCopyWait>;

export const AppResourcesDto = z.object({
  apps: z.array(RunningApp),
  inUseBytes: z.int(),
  budgetBytes: z.int(),
  totalBytes: z.int(),
});
export type AppResourcesDto = z.infer<typeof AppResourcesDto>;

/** What opening a running app answers: where to look, whether the browser is signed in, or why not. */
export const AppOpenDto = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    url: z.string().max(4096),
    signedIn: z.boolean(),
    copyId: CopyId,
    signedOutBecause: z.string().nullable(),
    notesTo: z.object({ kind: z.enum(NotesTo), taskId: TaskId }).nullable(),
  }),
  z.strictObject({
    ok: z.literal(false),
    problem: z.string(),
    ask: AppBudgetAsk.nullable(),
    /** The end of what the start printed, masked; empty when it printed nothing. */
    output: z.string(),
  }),
]);
export type AppOpenDto = z.infer<typeof AppOpenDto>;
