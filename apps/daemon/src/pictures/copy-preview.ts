import {
  AppOpenHow,
  AppTargetKind,
  copyStartCommand,
  TaskPreviewState,
  type AppAnswer,
  type TaskId,
  type TaskPreviewDto,
  type TaskPreviewOpenDto,
} from '@10db/contracts';
import {
  getLocalCopy,
  getProject,
  getPullRequestCopy,
  getTask,
  latestWorkstreamOf,
  type TendbDatabase,
} from '@10db/db';
import type { AppRuntime } from '../app-runtime';
import { copyOfTask, passOfTask } from './copy-task';

// A task in a separate copy shows the builder its own running app: Open Preview on its card and in its
// drawer. The app runtime runs the app, whoever asked, so `stateOf` asks it where the copy's app answers and
// whether that still answers; a copy with no such address, or none that answers, can be started. `stateOf` says
// `none` (no copy stands, or the project has no copy app command), `stopped` or `running` and starts nothing.
// `open` has the runtime start the app and run the copy's dev login for the address that signs the builder in;
// a dev login that fails or is absent opens the plain address.

export interface CopyPreviewDeps {
  readonly db: TendbDatabase;
  /** None runs no copy app, so a copy has no preview (a daemon without the runtime). */
  readonly runtime: Pick<AppRuntime, 'open' | 'appUrlOf' | 'waiting'> | undefined;
  /** Whether the task's copy is being torn down, so its app is not asked or started again. */
  readonly held: (taskId: TaskId) => boolean;
  /** Whether anything answers at the address. Absent, no copy app is known to run, so each can be started. */
  readonly answers?: (appUrl: string) => Promise<boolean>;
}

export interface CopyPreview {
  /** Where the task's own app stands; starts nothing. */
  stateOf(taskId: TaskId): Promise<TaskPreviewDto>;
  /** The address to open for the task's own app, starting it and signing in when the project can. */
  open(taskId: TaskId, signal: AbortSignal, answer?: AppAnswer): Promise<TaskPreviewOpenDto>;
  /** The open of the task's app under way, if any. */
  openingOf(taskId: TaskId): Promise<TaskPreviewOpenDto> | undefined;
}

export function createCopyPreview(deps: CopyPreviewDeps): CopyPreview {
  const answers = deps.answers ?? (() => Promise.resolve(false));
  const opening = new Map<TaskId, Promise<TaskPreviewOpenDto>>();

  /** Whether the task's newest run was in a batch with a separate copy of its own: Your folder's work has none. */
  const inSeparateCopy = (taskId: TaskId): boolean => {
    const batchId = latestWorkstreamOf(deps.db, taskId)?.batchId ?? null;
    return (
      batchId !== null &&
      (getLocalCopy(deps.db, batchId) !== null || getPullRequestCopy(deps.db, batchId) !== null)
    );
  };

  const standing = (taskId: TaskId) => (deps.held(taskId) ? null : copyOfTask(deps.db, taskId));

  async function openNow(
    taskId: TaskId,
    signal: AbortSignal,
    answer: AppAnswer | undefined,
  ): Promise<TaskPreviewOpenDto> {
    if (deps.runtime === undefined)
      return { ok: false, problem: "The project's copies serve no app", ask: null };
    const opened = await deps.runtime.open(
      { kind: AppTargetKind.Task, taskId },
      AppOpenHow.Preview,
      signal,
      answer,
    );
    return opened.ok
      ? { ok: true, url: opened.url, signedIn: opened.signedIn }
      : { ok: false, problem: opened.problem, ask: opened.ask };
  }

  return {
    async stateOf(taskId) {
      if (deps.runtime?.waiting({ kind: AppTargetKind.Task, taskId }) === true)
        return { state: TaskPreviewState.Waiting };
      const project = getProject(deps.db, getTask(deps.db, taskId).projectId);
      const copy = standing(taskId);
      if (copy === null) {
        // A task whose copy is gone can still be run: the runtime cuts one at its branch or its landed commit.
        const runnable =
          deps.runtime !== undefined &&
          !deps.held(taskId) &&
          passOfTask(deps.db, taskId) === null &&
          copyStartCommand(project) !== null &&
          inSeparateCopy(taskId);
        return { state: runnable ? TaskPreviewState.Stopped : TaskPreviewState.None };
      }
      // A pass copy's app is its pass's, kept up by the Workbench.
      if (copy.appUrl !== null) return { state: TaskPreviewState.Running };
      if (copyStartCommand(project) === null) return { state: TaskPreviewState.None };
      const at = deps.runtime?.appUrlOf(copy.copyId) ?? null;
      if (at !== null && (await answers(at))) return { state: TaskPreviewState.Running };
      return { state: TaskPreviewState.Stopped };
    },
    openingOf(taskId) {
      return opening.get(taskId);
    },
    open(taskId, signal, answer) {
      const under = opening.get(taskId);
      if (under !== undefined) return under;
      const run = openNow(taskId, signal, answer).finally(() => {
        opening.delete(taskId);
      });
      opening.set(taskId, run);
      return run;
    },
  };
}
