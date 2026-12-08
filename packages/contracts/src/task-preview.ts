import { z } from 'zod';
import { AppBudgetAsk } from './app-resources';

// A task working in a separate copy can show its own running app to the builder: Open Preview on its
// card and in its drawer. The app is the project's copy app command's, run in the copy's folder.

/**
 * Where a task's own app stands:
 * - `none`: the task has no copy standing, or its project's copies serve no app;
 * - `stopped`: the copy stands and the project knows how to start its app, which is not answering now;
 * - `running`: the copy's app answers at an address 10db knows;
 * - `waiting`: starting it waits for memory another copy's app is using.
 */
export const TaskPreviewState = {
  None: 'none',
  Stopped: 'stopped',
  Running: 'running',
  Waiting: 'waiting',
} as const;
export type TaskPreviewState = (typeof TaskPreviewState)[keyof typeof TaskPreviewState];

export const TaskPreviewDto = z.strictObject({
  state: z.enum([
    TaskPreviewState.None,
    TaskPreviewState.Stopped,
    TaskPreviewState.Running,
    TaskPreviewState.Waiting,
  ]),
});
export type TaskPreviewDto = z.infer<typeof TaskPreviewDto>;

/**
 * What asking for a task's preview answers: the address to open in the builder's browser, the copy's app
 * started first when it was not running. `signedIn` is true when the address is the copy's dev login's,
 * which signs the builder in at the copy's own app; false when the project has none or it failed, so the
 * plain address opens. A sign-in address carries its token and is never logged.
 */
export const TaskPreviewOpenDto = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), url: z.string().max(4096), signedIn: z.boolean() }),
  z.strictObject({ ok: z.literal(false), problem: z.string(), ask: AppBudgetAsk.nullable() }),
]);
export type TaskPreviewOpenDto = z.infer<typeof TaskPreviewOpenDto>;
