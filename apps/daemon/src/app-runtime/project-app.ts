import {
  AppOpenHow,
  AppTargetKind,
  copyStartCommand,
  TaskPreviewState,
  type AppAnswer,
  type ProjectAppDto,
  type ProjectId,
  type TaskPreviewOpenDto,
} from '@10db/contracts';
import { getProject, type TendbDatabase } from '@10db/db';
import type { AppRuntime } from './app-runtime';

// Open the App: the project's own app at its base branch, in a scratch copy the app runtime cuts and idles
// out like any other. It belongs to no task, so a note made in it names its page afterwards.

export interface ProjectApp {
  /** Where the project's scratch app stands; starts nothing. */
  stateOf(projectId: ProjectId): ProjectAppDto;
  /** Runs the scratch app and signs the Preview window in; starts it when it is not running. */
  open(projectId: ProjectId, answer?: AppAnswer, how?: AppOpenHow): Promise<TaskPreviewOpenDto>;
  /** Aborts every open still waiting, at shutdown. */
  close(): void;
}

export function createProjectApp(deps: {
  readonly db: TendbDatabase;
  readonly runtime: Pick<AppRuntime, 'open' | 'expect' | 'waiting' | 'resources'>;
}): ProjectApp {
  const targetOf = (projectId: ProjectId) => ({ kind: AppTargetKind.Scratch, projectId }) as const;
  const opening = new Set<AbortController>();
  return {
    close() {
      for (const abort of opening) abort.abort();
    },
    stateOf(projectId) {
      const project = getProject(deps.db, projectId);
      const target = targetOf(projectId);
      const base = { expect: deps.runtime.expect(target), baseBranch: project.baseBranch };
      if (copyStartCommand(project) === null)
        return { ...base, expect: null, state: TaskPreviewState.None };
      if (deps.runtime.waiting(target)) return { ...base, state: TaskPreviewState.Waiting };
      const running = deps.runtime
        .resources()
        .apps.some(
          (app) => app.target.kind === AppTargetKind.Scratch && app.target.projectId === projectId,
        );
      return { ...base, state: running ? TaskPreviewState.Running : TaskPreviewState.Stopped };
    },
    async open(projectId, answer, how = AppOpenHow.Preview) {
      const abort = new AbortController();
      opening.add(abort);
      const opened = await deps.runtime
        .open(targetOf(projectId), how, abort.signal, answer)
        .finally(() => opening.delete(abort));
      return opened.ok
        ? {
            ok: true,
            url: opened.url,
            signedIn: opened.signedIn,
            copyId: opened.copyId,
            signedOutBecause: opened.signedOutBecause,
            route: null,
          }
        : { ok: false, problem: opened.problem, ask: opened.ask };
    },
  };
}
