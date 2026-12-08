import {
  TaskPreviewState,
  type AppUrl,
  type CopyId,
  type TaskId,
  type TaskPreviewDto,
  type TaskPreviewOpenDto,
} from '@10db/contracts';
import { getProject, getTask, type TendbDatabase } from '@10db/db';
import { runCopyApp } from './copy-app';
import { copyOfTask } from './copy-task';
import { devLoginAt, runDevLogin, type SignInDeps } from './sign-in';

// A task in a separate copy shows the builder its own running app: Open Preview on its card and in its
// drawer. The copy app command that takes the copy's pictures is idempotent (it starts the app when it is
// not running and prints its address), so the address of a copy's app is remembered from its last start and
// asked whether it still answers; a copy with no such address, or none that answers, can be started.
// `stateOf` says `none` (no copy stands, or the project has no copy app command), `stopped` or `running`
// and starts nothing. An address is remembered from every copy app start that succeeded, a picture's or
// the preview's. `open` runs the copy app command, then the copy's dev login for the address that signs
// the builder in; a dev login that fails or is absent opens the plain address.

export interface CopyPreviewDeps {
  readonly db: TendbDatabase;
  readonly signIn: SignInDeps;
  /** The daemon's API port, which no app address may name; settles once it listens. */
  readonly daemonPort: () => Promise<number>;
  /** Whether the task's copy is being torn down, so its app is not asked or started again. */
  readonly held: (taskId: TaskId) => boolean;
  /** Whether anything answers at the address. Absent, no copy app is known to run, so each can be started. */
  readonly answers?: (appUrl: string) => Promise<boolean>;
}

export interface CopyPreview {
  /** Remembers where a copy's own app answered, as its start printed. */
  remember(copyId: CopyId, appUrl: AppUrl): void;
  /** Where the task's own app stands; starts nothing. */
  stateOf(taskId: TaskId): Promise<TaskPreviewDto>;
  /** The address to open for the task's own app, starting it and signing in when the project can. */
  open(taskId: TaskId, signal: AbortSignal): Promise<TaskPreviewOpenDto>;
  /** The open of the task's app under way, if any. */
  openingOf(taskId: TaskId): Promise<TaskPreviewOpenDto> | undefined;
}

export function createCopyPreview(deps: CopyPreviewDeps): CopyPreview {
  const answers = deps.answers ?? (() => Promise.resolve(false));
  const known = new Map<CopyId, AppUrl>();
  const opening = new Map<TaskId, Promise<TaskPreviewOpenDto>>();

  const standing = (taskId: TaskId) => (deps.held(taskId) ? null : copyOfTask(deps.db, taskId));

  async function openNow(taskId: TaskId, signal: AbortSignal): Promise<TaskPreviewOpenDto> {
    const project = getProject(deps.db, getTask(deps.db, taskId).projectId);
    const copy = standing(taskId);
    if (copy === null)
      return { ok: false, problem: 'The task has no separate copy standing, so it has no app' };
    let appUrl = copy.appUrl;
    if (appUrl === null) {
      if (project.copyAppCommand === null)
        return { ok: false, problem: "The project's copies serve no app" };
      const ran = await runCopyApp(deps.signIn, project, copy, await deps.daemonPort(), signal);
      if (!ran.ok)
        return {
          ok: false,
          problem: `The task's copy app command didn't bring the app up: ${ran.problem}`,
        };
      appUrl = ran.appUrl;
      known.set(copy.copyId, appUrl);
    }
    const plain = new URL('/', appUrl).href;
    if (devLoginAt(project, true) === null) return { ok: true, url: plain, signedIn: false };
    // A dev login that fails still leaves the app to open, as the builder's own sign-in.
    const login = await runDevLogin(deps.signIn, project, signal, { appUrl, copy });
    return login.ok
      ? { ok: true, url: login.url, signedIn: true }
      : { ok: true, url: plain, signedIn: false };
  }

  return {
    remember(copyId, appUrl) {
      known.set(copyId, appUrl);
    },
    async stateOf(taskId) {
      const project = getProject(deps.db, getTask(deps.db, taskId).projectId);
      const copy = standing(taskId);
      if (copy === null) return { state: TaskPreviewState.None };
      // A pass copy's app is its pass's, kept up by the Workbench.
      if (copy.appUrl !== null) return { state: TaskPreviewState.Running };
      if (project.copyAppCommand === null) return { state: TaskPreviewState.None };
      const at = known.get(copy.copyId);
      if (at !== undefined && (await answers(at))) return { state: TaskPreviewState.Running };
      return { state: TaskPreviewState.Stopped };
    },
    openingOf(taskId) {
      return opening.get(taskId);
    },
    open(taskId, signal) {
      const under = opening.get(taskId);
      if (under !== undefined) return under;
      const run = openNow(taskId, signal).finally(() => {
        opening.delete(taskId);
      });
      opening.set(taskId, run);
      return run;
    },
  };
}
