import {
  AppOpenHow,
  AppPhase,
  AppStartChoice,
  AreaRole,
  AppTargetKind,
  copyStartCommand,
  pageLabel,
  TaskPreviewState,
  type AppAnswer,
  type AppTarget,
  type AppUrl,
  type TaskId,
  type TryItPage,
  type TaskPreviewDto,
  type TaskPreviewFailure,
  type TaskPreviewOpenDto,
  type TaskPreviewStart,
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
// a dev login that fails or is absent opens the plain address. A start can take minutes, so how far it is and what
// the last one failed of are kept here, in memory, for every window that shows the task.

export interface CopyPreviewDeps {
  readonly db: TendbDatabase;
  readonly now: () => number;
  readonly runtime: Pick<
    AppRuntime,
    'open' | 'appUrlOf' | 'runningAt' | 'left' | 'mayStop' | 'waiting' | 'expect'
  >;
  /** Whether the task's copy is being torn down, so its app is not asked or started again. */
  readonly held: (taskId: TaskId) => boolean;
  /** The end of a start's log, masked, so its last line can say what the start is doing. Absent, nothing is said. */
  readonly logTail?: (path: string) => Promise<string>;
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
  /** Ends the open under way, and with it a start nothing else waits for; whether there was one. */
  cancel(taskId: TaskId): Promise<boolean>;
}

/** An open under way, and the way to end it. */
interface Opening {
  readonly run: Promise<TaskPreviewOpenDto>;
  readonly abort: AbortController;
}

/** The steps that bring an app up; an app already up goes straight to its sign-in. */
const BRINGS_UP: ReadonlySet<AppPhase> = new Set([
  AppPhase.Cut,
  AppPhase.Setup,
  AppPhase.Start,
  AppPhase.Wait,
]);

/** One line of the drawer, cut there by its own ellipsis. */
const DOING_CHARS = 200;

export function createCopyPreview(deps: CopyPreviewDeps): CopyPreview {
  const answers = deps.answers ?? (() => Promise.resolve(false));
  const opening = new Map<TaskId, Opening>();
  const starts = new Map<TaskId, Omit<TaskPreviewStart, 'doing'>>();
  const logs = new Map<TaskId, string>();
  const failures = new Map<TaskId, TaskPreviewFailure>();

  function reached(taskId: TaskId, phase: AppPhase): void {
    const at = new Date(deps.now()).toISOString();
    const under = starts.get(taskId);
    if (under === undefined && !BRINGS_UP.has(phase)) return;
    if (under?.phase === phase) return;
    starts.set(taskId, { phase, phaseSince: at, since: under?.since ?? at });
  }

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
    cancelled: AbortSignal,
  ): Promise<TaskPreviewOpenDto> {
    // The runtime keeps what watches a copy's app, and starts the app again for others once this open is over.
    let over = false;
    const opened = await deps.runtime
      .open(
        { kind: AppTargetKind.Task, taskId },
        how,
        AbortSignal.any([signal, cancelled]),
        answer,
        {
          onPhase: (phase) => {
            if (!over) reached(taskId, phase);
          },
          onLog: (path) => {
            if (!over) logs.set(taskId, path);
          },
        },
      )
      .finally(() => {
        over = true;
      });
    if (cancelled.aborted || (!opened.ok && answer?.choice === AppStartChoice.Cancel))
      return { ok: false, problem: 'Stopped before it was up', ask: null, cancelled: true };
    if (opened.ok)
      return {
        ok: true,
        url: opened.url,
        signedIn: opened.signedIn,
        copyId: opened.copyId,
        signedOutBecause: opened.signedOutBecause,
        route: pageOf(taskId).route,
      };
    // An ask is a question, not a failure, and a daemon that is stopping ends every start.
    if (opened.ask === null && !signal.aborted)
      failures.set(taskId, { problem: opened.problem, output: opened.output });
    return { ok: false, problem: opened.problem, ask: opened.ask };
  }

  const running = (target: AppTarget, url: AppUrl) => ({
    failure: null,
    url,
    mayStop: deps.runtime.mayStop(target),
    state: TaskPreviewState.Running,
  });

  const stopped = async (target: AppTarget) => ({
    left: await deps.runtime.left(target),
    state: TaskPreviewState.Stopped,
  });

  /** What the start printed last: "Restoring the database". */
  async function doing(taskId: TaskId): Promise<string | null> {
    const path = logs.get(taskId);
    if (path === undefined || deps.logTail === undefined) return null;
    const lines = (await deps.logTail(path)).split('\n').map((line) => line.trim());
    return lines.findLast((line) => line !== '')?.slice(0, DOING_CHARS) ?? null;
  }

  return {
    async stateOf(taskId) {
      const page = pageOf(taskId);
      const copy = standing(taskId);
      const facts = {
        page,
        committedOnly: false,
        start: null,
        url: null,
        left: null,
        mayStop: false,
        failure: failures.get(taskId) ?? null,
        codeStands: copy !== null,
      };
      const none = { ...facts, expect: null, state: TaskPreviewState.None };
      const target = { kind: AppTargetKind.Task, taskId } as const;
      const expect = deps.runtime.expect(target);
      const base = { ...facts, expect };
      const under = starts.get(taskId);
      const start = under === undefined ? null : { ...under, doing: await doing(taskId) };
      if (deps.runtime.waiting(target)) return { ...base, start, state: TaskPreviewState.Waiting };
      if (start !== null) return { ...base, start, state: TaskPreviewState.Starting };
      const project = getProject(deps.db, getTask(deps.db, taskId).projectId);
      if (copy === null) {
        // A task whose copy is gone can still be run: the runtime cuts one at its branch or its landed commit.
        const runnable =
          !deps.held(taskId) &&
          passOfTask(deps.db, taskId) === null &&
          copyStartCommand(project) !== null &&
          (inSeparateCopy(taskId) || hasBranch(taskId));
        if (!runnable) return { ...base, state: TaskPreviewState.None };
        const committedOnly = !inSeparateCopy(taskId);
        const url = deps.runtime.runningAt(target);
        return url !== null && (await answers(url))
          ? { ...base, ...running(target, url), committedOnly }
          : { ...base, ...(await stopped(target)), committedOnly };
      }
      // A pass copy's app is its pass's, kept up by the Workbench.
      if (copy.appUrl !== null)
        return { ...none, url: copy.appUrl, state: TaskPreviewState.Running };
      if (copyStartCommand(project) === null) return none;
      const at = deps.runtime.appUrlOf(copy.copyId);
      if (at !== null && (await answers(at))) return { ...base, ...running(target, at) };
      return { ...base, ...(await stopped(target)) };
    },
    openingOf(taskId) {
      return opening.get(taskId)?.run;
    },
    async cancel(taskId) {
      const under = opening.get(taskId);
      if (under === undefined) return false;
      under.abort.abort();
      await under.run.catch(() => undefined);
      return true;
    },
    open(taskId, signal, answer, how = AppOpenHow.Browser) {
      const under = opening.get(taskId);
      if (under !== undefined) return under.run;
      failures.delete(taskId);
      const abort = new AbortController();
      const run = openNow(taskId, signal, answer, how, abort.signal).finally(() => {
        opening.delete(taskId);
        starts.delete(taskId);
        logs.delete(taskId);
      });
      opening.set(taskId, { run, abort });
      return run;
    },
  };
}
