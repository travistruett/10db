import { existsSync } from 'node:fs';
import {
  parseProjectFile,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  unusableProjectFile,
  type ProjectFileSnapshot,
  type ProjectId,
} from '@10db/contracts';
import { getProject, listActiveProjects, setProjectFile } from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';

/** How often every project's file is read again: a merge or a pull moves HEAD and nothing says so. */
export const PROJECT_FILE_RECHECK_MS = 60_000;

export interface ProjectFileDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly git: Pick<Git, 'fileAt'>;
  readonly logger: Pick<Logger, 'debug' | 'warn'>;
}

function snapshotOf(found: Awaited<ReturnType<Git['fileAt']>>): ProjectFileSnapshot | null {
  switch (found.kind) {
    case 'missing':
      return null;
    case 'file':
      return parseProjectFile(found.text);
    case 'not_regular':
      return unusableProjectFile('It is a link or a folder, not a file.');
    case 'too_large':
      return unusableProjectFile(`It is larger than ${String(PROJECT_FILE_MAX_BYTES / 1024)} KB.`);
  }
}

/**
 * Reads `10db.json` as the project folder's HEAD has it committed, never the working tree or a copy's
 * branch, and records what it says. A git failure keeps what was read last.
 */
export async function refreshProjectFile(
  deps: ProjectFileDeps,
  projectId: ProjectId,
  signal?: AbortSignal,
): Promise<void> {
  const { repoPath } = getProject(deps.state.db, projectId);
  let found: Awaited<ReturnType<Git['fileAt']>>;
  try {
    found = await deps.git.fileAt(repoPath, 'HEAD', PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
  } catch (error) {
    deps.logger.debug({ projectId, err: error }, `${PROJECT_FILE_NAME} not read`);
    return;
  }
  if (signal?.aborted === true) return;
  deps.state.write((ctx) => {
    setProjectFile(ctx, projectId, snapshotOf(found));
  });
}

/** Reads every active project's file now and again each `PROJECT_FILE_RECHECK_MS`, until stopped. */
export function watchProjectFiles(deps: ProjectFileDeps & { readonly clock: Clock }): {
  stop(): Promise<void>;
} {
  const stopping = new AbortController();
  let sweeping: Promise<void> = Promise.resolve();
  let next: { cancel(): void } | null = null;
  async function sweep(): Promise<void> {
    for (const project of listActiveProjects(deps.state.db)) {
      if (stopping.signal.aborted) return;
      if (existsSync(project.repoPath)) await refreshProjectFile(deps, project.id, stopping.signal);
    }
  }
  function run(): void {
    sweeping = sweep()
      .catch((error: unknown) => {
        deps.logger.warn({ err: error }, `the projects' ${PROJECT_FILE_NAME} files not read`);
      })
      .finally(() => {
        // Set once a sweep ends, so a slow one is never run over by the next.
        if (!stopping.signal.aborted) next = deps.clock.setTimeout(run, PROJECT_FILE_RECHECK_MS);
      });
  }
  run();
  return {
    async stop() {
      stopping.abort();
      next?.cancel();
      await sweeping;
    },
  };
}
