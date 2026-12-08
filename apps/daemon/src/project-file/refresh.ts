import { existsSync } from 'node:fs';
import {
  parseProjectFile,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  unusableProjectFile,
  type ProjectDto,
  type ProjectFileSnapshot,
  type ProjectId,
} from '@10db/contracts';
import { getProject, listActiveProjects, setProjectFile } from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';

/** How often every project's file is read again: a fetch moves origin's base branch and nothing says so. */
const PROJECT_FILE_RECHECK_MS = 60_000;

interface ProjectFileDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly git: Pick<Git, 'fileAt' | 'remoteTrackingCommit'>;
  readonly logger: Pick<Logger, 'debug' | 'warn'>;
  /**
   * Told a project's file changed or its base branch moved on origin, so what depends on the code (a failing
   * picture sign-in) is looked at again. The first commit seen for a project, held in `seen`, is no move.
   */
  readonly recheck?: (projectId: ProjectId) => void;
  readonly seen?: Map<ProjectId, string | null>;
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
 * Reads `10db.json` as origin's base branch has it, at the commit `refs/remotes/origin/<base>` names by
 * that exact name, and records what it says. Never the folder's HEAD, its working tree or a copy's
 * branch: lanes commit and write there, and what the file names is run. With no such ref nothing is
 * read and Settings rules. A git failure keeps what was read last. True when there is no file to use.
 */
export async function refreshProjectFile(
  deps: ProjectFileDeps,
  projectId: ProjectId,
  signal?: AbortSignal,
): Promise<boolean> {
  const { repoPath, baseBranch } = getProject(deps.state.db, projectId);
  let found: Awaited<ReturnType<Git['fileAt']>>;
  let seenCommit: string | null;
  try {
    const commit = await deps.git.remoteTrackingCommit(repoPath, baseBranch);
    seenCommit = commit;
    found =
      commit === null
        ? { kind: 'missing' }
        : await deps.git.fileAt(repoPath, commit, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
  } catch (error) {
    deps.logger.debug({ projectId, err: error }, `${PROJECT_FILE_NAME} not read`);
    return false;
  }
  if (signal?.aborted === true) return false;
  const before = getProject(deps.state.db, projectId).updatedAt;
  deps.state.write((ctx) => {
    setProjectFile(ctx, projectId, snapshotOf(found));
  });
  // `setProjectFile` touches the row only when what the file says changed.
  const changed = getProject(deps.state.db, projectId).updatedAt !== before;
  const moved =
    deps.seen !== undefined && deps.seen.has(projectId) && deps.seen.get(projectId) !== seenCommit;
  deps.seen?.set(projectId, seenCommit);
  if (moved || changed) deps.recheck?.(projectId);
  return found.kind === 'missing';
}

/**
 * Reads every active project's file now and again each `PROJECT_FILE_RECHECK_MS`, until stopped. A
 * project whose base branch on origin has no file is handed to `whenMissing`, which proposes one.
 */
export function watchProjectFiles(
  deps: Omit<ProjectFileDeps, 'seen'> & {
    readonly clock: Clock;
    readonly whenMissing?: (project: ProjectDto, signal: AbortSignal) => Promise<void>;
  },
): {
  stop(): Promise<void>;
} {
  const stopping = new AbortController();
  const seen = new Map<ProjectId, string | null>();
  let sweeping: Promise<void> = Promise.resolve();
  let next: { cancel(): void } | null = null;
  async function sweep(): Promise<void> {
    for (const project of listActiveProjects(deps.state.db)) {
      if (stopping.signal.aborted) return;
      if (!existsSync(project.repoPath)) continue;
      const missing = await refreshProjectFile({ ...deps, seen }, project.id, stopping.signal);
      if (missing && deps.whenMissing !== undefined)
        await deps.whenMissing(project, stopping.signal);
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
