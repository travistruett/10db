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
  z.strictObject({ ok: z.literal(false), problem: z.string(), ask: AppBudgetAsk.nullable() }),
]);
export type AppOpenDto = z.infer<typeof AppOpenDto>;
