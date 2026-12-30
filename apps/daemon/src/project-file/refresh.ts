import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  parseProjectFile,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_NAME,
  ProjectFileFrom,
  unusableProjectFile,
  type ProjectDto,
  type ProjectFileActions,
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

/** What a project's setup run says of the file's own commands. */
export type ProjectFileProof =
  | { readonly kind: 'proved'; readonly at: string }
  /**
   * A run found that a copy of these would touch the builder's own stack or leaves something behind, or that they
   * work only with changes the base does not have yet.
   */
  | { readonly kind: 'unsafe' }
  /** No run of these commands has ended, or it says nothing of either. */
  | { readonly kind: 'unknown' };

interface ProjectFileDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly git: Pick<
    Git,
    'fileAt' | 'remoteTrackingCommit' | 'branchTip' | 'remoteUrl' | 'filesChangedBetween'
  >;
  readonly logger: Pick<Logger, 'debug' | 'warn'>;
  /**
   * Told a project's file changed or its base branch moved on origin, so what depends on the code (a failing
   * picture sign-in) is looked at again. The first commit seen for a project, held in `seen`, is no move.
   */
  readonly recheck?: (projectId: ProjectId) => void;
  /**
   * The builder's commit of the file while the base has none, as the run recorded it: its snapshot is the
   * project's until the base holds the file. Null when no commit waits.
   */
  readonly proposal?: (projectId: ProjectId) => {
    readonly actions: ProjectFileActions;
    readonly sha: string;
    readonly url: string | null;
    readonly onlyFile: boolean;
    readonly usable: boolean;
  } | null;
  /** What the project's setup run says of the file being read; absent for a reader that does not know. */
  readonly proof?: (
    projectId: ProjectId,
    file: Pick<ProjectFileSnapshot, 'actions' | 'copy'>,
  ) => ProjectFileProof;
  /** Told what the base's own file and its paths did since the last read, so a committed setup is kept true. */
  readonly baseRead?: (
    projectId: ProjectId,
    change: { readonly fileChanged: boolean; readonly paths: readonly string[] },
  ) => void;
  /**
   * The commit 10db landed in the folder for the builder's Commit. A project with no origin has no push to
   * check its base by, so a file on its local base is used only when it is the file of that commit.
   */
  readonly landed?: (projectId: ProjectId) => string | null;
  /** Told once per base commit that a no-origin project's local base holds a file that is not 10db's own. */
  readonly baseChanged?: (projectId: ProjectId, branch: string) => void;
  readonly seen?: Map<ProjectId, string | null>;
  /** The text of each project's base file at the last read; null for none. */
  readonly seenFile?: Map<ProjectId, string | null>;
}

/** Said while the committed file changes more than itself and its pull request has not merged. */
const WAITS_FOR_MERGE =
  "10db.json's pull request also changes other files, so it is used once it merges.";

/** What one read of `10db.json` found, parsed; null when there is no file. */
export function projectFileSnapshot(
  found: Awaited<ReturnType<Git['fileAt']>>,
): ProjectFileSnapshot | null {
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
    // A project with no origin has no base on one: its own branch is the base, and the file the builder's
    // commit landed there is read back.
    let commit = await deps.git.remoteTrackingCommit(repoPath, baseBranch);
    let local = false;
    if (commit === null && (await deps.git.remoteUrl(repoPath, 'origin')) === null) {
      commit = await deps.git.branchTip(repoPath, baseBranch);
      local = true;
    }
    seenCommit = commit;
    found =
      commit === null
        ? { kind: 'missing' }
        : await deps.git.fileAt(repoPath, commit, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
    // Lanes write the local base, and the file names commands that run in the builder's folder: only the file
    // of 10db's own landed commit is taken from it. Any other keeps the last snapshot and tells the builder.
    if (local && found.kind !== 'missing') {
      const own = deps.landed?.(projectId) ?? null;
      const ownFile =
        own === null
          ? null
          : await deps.git.fileAt(repoPath, own, PROJECT_FILE_NAME, PROJECT_FILE_MAX_BYTES);
      const same = ownFile?.kind === 'file' && found.kind === 'file' && ownFile.text === found.text;
      if (!same) {
        if (deps.seen?.get(projectId) !== seenCommit) {
          deps.seen?.set(projectId, seenCommit);
          deps.baseChanged?.(projectId, baseBranch);
        }
        return false;
      }
    }
  } catch (error) {
    deps.logger.debug({ projectId, err: error }, `${PROJECT_FILE_NAME} not read`);
    return false;
  }
  if (signal?.aborted === true) return false;
  const stored = getProject(deps.state.db, projectId);
  const proposed = found.kind === 'missing' ? (deps.proposal?.(projectId) ?? null) : null;
  // A reader that does not know of the builder's commit leaves the snapshot that does as it is.
  const kept =
    found.kind === 'missing' &&
    deps.proposal === undefined &&
    stored.repoFile?.from === ProjectFileFrom.Proposed
      ? {
          actions: stored.repoFile.actions,
          copy: stored.repoFile.copy,
          problem: stored.repoFile.problem,
          from: stored.repoFile.from,
          proposal: stored.repoFile.proposal,
          provedAt: stored.repoFile.provedAt,
        }
      : null;
  const read =
    proposed !== null ? proposalSnapshot(proposed) : (kept ?? projectFileSnapshot(found));
  const snapshot =
    read === null
      ? null
      : {
          ...read,
          provedAt: provedAtOf(
            read,
            stored.repoFile ?? null,
            deps.proof?.(projectId, read) ?? { kind: 'unknown' },
          ),
        };
  deps.state.write((ctx) => {
    setProjectFile(ctx, projectId, snapshot);
  });
  const changed = !isDeepStrictEqual(
    getProject(deps.state.db, projectId).repoFile,
    stored.repoFile,
  );
  const previous = deps.seen?.get(projectId);
  const moved = deps.seen !== undefined && deps.seen.has(projectId) && previous !== seenCommit;
  deps.seen?.set(projectId, seenCommit);
  if (moved || changed) deps.recheck?.(projectId);
  if (deps.baseRead !== undefined) {
    const text = found.kind === 'file' ? found.text : null;
    const seenFile = deps.seenFile ?? new Map<ProjectId, string | null>();
    const knew = seenFile.has(projectId);
    // The first look after a start is no change: it only says what the base holds.
    const fileChanged = knew && seenFile.get(projectId) !== text;
    seenFile.set(projectId, text);
    let paths: string[] = [];
    if (moved && previous !== null && previous !== undefined && seenCommit !== null) {
      try {
        paths = await deps.git.filesChangedBetween(repoPath, previous, seenCommit);
      } catch {
        // A commit the checkout no longer holds: no path is known, so none re-proves anything.
      }
    }
    if (fileChanged || paths.length > 0) deps.baseRead(projectId, { fileChanged, paths });
  }
  return found.kind === 'missing';
}

/**
 * When the file's commands were last proved. The proof stands while the commands are the ones it ran, through the
 * proofs that run again as the base moves, until one finds a copy of them unsafe.
 */
function provedAtOf(
  read: ProjectFileSnapshot,
  before: ProjectFileSnapshot | null,
  proof: ProjectFileProof,
): string | null {
  if (read.problem !== null) return null;
  switch (proof.kind) {
    case 'proved':
      return proof.at;
    case 'unsafe':
      return null;
    case 'unknown':
      return before !== null &&
        isDeepStrictEqual(before.actions, read.actions) &&
        isDeepStrictEqual(before.copy, read.copy)
        ? before.provedAt
        : null;
  }
}

/** The file the builder's commit proposes, in the place of a base file that does not exist yet. */
function proposalSnapshot(
  proposed: NonNullable<ReturnType<NonNullable<ProjectFileDeps['proposal']>>>,
): ProjectFileSnapshot {
  const { sha, url, onlyFile } = proposed;
  return {
    actions: proposed.usable ? proposed.actions : {},
    copy: null,
    problem: proposed.usable ? null : WAITS_FOR_MERGE,
    from: ProjectFileFrom.Proposed,
    proposal: { sha, url, onlyFile },
    provedAt: null,
  };
}

/**
 * Reads every active project's file now and again each `PROJECT_FILE_RECHECK_MS`, until stopped. A
 * project whose base branch on origin has no file is handed to `whenMissing`, which proposes one.
 */
export function watchProjectFiles(
  deps: Omit<ProjectFileDeps, 'seen' | 'seenFile'> & {
    readonly clock: Clock;
    readonly whenMissing?: (project: ProjectDto, signal: AbortSignal) => Promise<void>;
  },
): {
  stop(): Promise<void>;
} {
  const stopping = new AbortController();
  const seen = new Map<ProjectId, string | null>();
  const seenFile = new Map<ProjectId, string | null>();
  let sweeping: Promise<void> = Promise.resolve();
  let next: { cancel(): void } | null = null;
  async function sweep(): Promise<void> {
    for (const project of listActiveProjects(deps.state.db)) {
      if (stopping.signal.aborted) return;
      if (!existsSync(project.repoPath)) continue;
      const missing = await refreshProjectFile(
        { ...deps, seen, seenFile },
        project.id,
        stopping.signal,
      );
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
