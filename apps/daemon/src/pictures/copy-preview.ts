import {
  AppOpenHow,
  AreaRole,
  AppTargetKind,
  copyStartCommand,
  pageLabel,
  TaskPreviewState,
  type AppAnswer,
  type TaskId,
  type TryItPage,
  type TaskPreviewDto,
  type TaskPreviewOpenDto,
} from '@10db/contracts';
import {
  getBatch,
  getLocalCopy,
  getProject,
  getPullRequestCopy,
  getTask,
  latestWorkstreamOf,
  type TendbDatabase,
} from '@10db/db';
import type { AppRuntime } from '../app-runtime';
import { copyOfTask, passOfTask } from './copy-task';

// A task with a page shows the builder its own running app: Try It on its card and in its
// drawer. The app runtime runs the app, whoever asked, so `stateOf` asks it where the copy's app answers and
// whether that still answers; a copy with no such address, or none that answers, can be started. `stateOf` says
// `none` (no copy stands, or the project has no copy app command), `stopped` or `running` and starts nothing.
// `open` has the runtime start the app and run the copy's dev login for the address that signs the builder in;
// a dev login that fails or is absent opens the plain address.

export interface CopyPreviewDeps {
  readonly db: TendbDatabase;
  readonly runtime: Pick<AppRuntime, 'open' | 'appUrlOf' | 'waiting' | 'expect'>;
  /** Whether the task's copy is being torn down, so its app is not asked or started again. */
  readonly held: (taskId: TaskId) => boolean;
  /** Whether anything answers at the address. Absent, no copy app is known to run, so each can be started. */
  readonly answers?: (appUrl: string) => Promise<boolean>;
}

export interface CopyPreview {
  /** Where the task's own app stands; starts nothing. */
  stateOf(taskId: TaskId): Promise<TaskPreviewDto>;
  /** The address to open for the task's own app, starting it and signing in when the project can. */
  open(
    taskId: TaskId,
    signal: AbortSignal,
    answer?: AppAnswer,
    how?: AppOpenHow,
  ): Promise<TaskPreviewOpenDto>;
  /** The open of the task's app under way, if any. */
  openingOf(taskId: TaskId): Promise<TaskPreviewOpenDto> | undefined;
}

export function createCopyPreview(deps: CopyPreviewDeps): CopyPreview {
  const answers = deps.answers ?? (() => Promise.resolve(false));
  const opening = new Map<TaskId, Promise<TaskPreviewOpenDto>>();

  /** Whether the task's newest run was in a batch with a separate copy of its own. */
  const inSeparateCopy = (taskId: TaskId): boolean => {
    const batchId = latestWorkstreamOf(deps.db, taskId)?.batchId ?? null;
    return (
      batchId !== null &&
      (getLocalCopy(deps.db, batchId) !== null || getPullRequestCopy(deps.db, batchId) !== null)
    );
  };

  /** Whether the task's newest batch records a branch, which a copy can be cut at: Your folder's work has one too. */
  const hasBranch = (taskId: TaskId): boolean => {
    const batchId = latestWorkstreamOf(deps.db, taskId)?.batchId ?? null;
    return batchId !== null && getBatch(deps.db, batchId).branch !== null;
  };

  /** The page Try It opens: the task's first page area with its route, else the app's root (an empty area). */
  const pageOf = (taskId: TaskId): TryItPage => {
    const task = getTask(deps.db, taskId);
    const project = getProject(deps.db, task.projectId);
    const area = project.areas.find(
      (one) => one.role === AreaRole.Page && task.areas.includes(one.name),
    );
    return area === undefined
      ? { area: '', label: project.name, route: '/' }
      : { area: area.name, label: pageLabel(area), route: area.route ?? '/' };
  };

  const standing = (taskId: TaskId) => (deps.held(taskId) ? null : copyOfTask(deps.db, taskId));

  async function openNow(
    taskId: TaskId,
    signal: AbortSignal,
    answer: AppAnswer | undefined,
    how: AppOpenHow,
  ): Promise<TaskPreviewOpenDto> {
    const opened = await deps.runtime.open(
      { kind: AppTargetKind.Task, taskId },
      how,
      signal,
      answer,
    );
    return opened.ok
      ? {
          ok: true,
          url: opened.url,
          signedIn: opened.signedIn,
          copyId: opened.copyId,
          signedOutBecause: opened.signedOutBecause,
          route: pageOf(taskId).route,
        }
      : { ok: false, problem: opened.problem, ask: opened.ask };
  }

  return {
    async stateOf(taskId) {
      const page = pageOf(taskId);
      const none = { expect: null, page, committedOnly: false, state: TaskPreviewState.None };
      const target = { kind: AppTargetKind.Task, taskId } as const;
      const expect = deps.runtime.expect(target);
      const base = { expect, page, committedOnly: false };
      if (deps.runtime.waiting(target)) return { ...base, state: TaskPreviewState.Waiting };
      const project = getProject(deps.db, getTask(deps.db, taskId).projectId);
      const copy = standing(taskId);
      if (copy === null) {
        // A task whose copy is gone can still be run: the runtime cuts one at its branch or its landed commit.
        const runnable =
          !deps.held(taskId) &&
          passOfTask(deps.db, taskId) === null &&
          copyStartCommand(project) !== null &&
          (inSeparateCopy(taskId) || hasBranch(taskId));
        return {
          ...base,
          committedOnly: runnable && !inSeparateCopy(taskId),
          state: runnable ? TaskPreviewState.Stopped : TaskPreviewState.None,
        };
      }
      // A pass copy's app is its pass's, kept up by the Workbench.
      if (copy.appUrl !== null) return { ...none, state: TaskPreviewState.Running };
      if (copyStartCommand(project) === null) return none;
      const at = deps.runtime.appUrlOf(copy.copyId);
      if (at !== null && (await answers(at))) return { ...base, state: TaskPreviewState.Running };
      return { ...base, state: TaskPreviewState.Stopped };
    },
    openingOf(taskId) {
      return opening.get(taskId);
    },
    open(taskId, signal, answer, how = AppOpenHow.Browser) {
      const under = opening.get(taskId);
      if (under !== undefined) return under;
      const run = openNow(taskId, signal, answer, how).finally(() => {
        opening.delete(taskId);
      });
      opening.set(taskId, run);
      return run;
    },
  };
}
