import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { CopyId, copyNameFor, type ProjectDto } from '@10db/contracts';
import { deleteAppSetting, getProject, setAppSetting } from '@10db/db';
import {
  copyJournalKey,
  madeWorktreeRoot,
  projectAtCheckout,
  removeScratch,
  seedAndInstall,
  TRY_PREFIX,
  worktreePathFor,
  type CopyJournal,
  type DeliveryContext,
} from '../delivery';
import { WORKTREE_LOCK_PREFIX } from '../git';
import { forgetCopyStorageState } from '../pictures';
import { copyAppPort } from '../sandbox';

// A copy the runtime makes for an app no lane or pass has a copy for: a worktree cut at a commit, installed,
// and journalled before it is made so a daemon that dies part way leaves a record the start-up sweep retires.

export type CutDeps = Pick<
  DeliveryContext,
  'state' | 'git' | 'logger' | 'dependencies' | 'worktreeRoot' | 'copyTeardown'
> & { readonly dataDir: string };

export interface CutInput {
  readonly project: ProjectDto;
  /** What the copy's name says it is for. */
  readonly title: string;
  /** The commit the copy is cut at. */
  readonly sha: string;
  readonly teardownCommand: string | null;
  readonly signal: AbortSignal;
}

export type Cut =
  | { readonly ok: true; readonly journal: CopyJournal }
  /** The journal stays: the caller retires what was made. */
  | {
      readonly ok: false;
      readonly journal: CopyJournal;
      readonly problem: string;
      readonly output: string;
    };

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Makes a worktree of the project at `sha`, seeded and installed. */
export async function cutCopy(deps: CutDeps, input: CutInput): Promise<Cut> {
  const { project, signal } = input;
  const copyId = CopyId.parse(randomBytes(6).toString('hex'));
  const branch = `${TRY_PREFIX}${copyId.slice(-6)}`;
  const path = worktreePathFor(madeWorktreeRoot(deps.worktreeRoot), project, branch);
  const journal: CopyJournal = {
    copyId,
    copyName: copyNameFor({ projectName: project.name, title: input.title, copyId }, new Set()),
    projectId: project.id,
    branch,
    path,
    sha: input.sha,
    teardownCommand: input.teardownCommand,
    port: copyAppPort(copyId),
  };
  deps.state.write((ctx) => {
    setAppSetting(ctx, copyJournalKey(copyId), journal);
  });
  const failed = (problem: string, output = ''): Cut => ({ ok: false, journal, problem, output });
  try {
    await deps.git.addWorktree({
      repo: project.repoPath,
      path,
      branch,
      startPoint: input.sha,
      lockReason: `${WORKTREE_LOCK_PREFIX}try_${copyId}`,
    });
    const prepared = await seedAndInstall(deps, {
      owner: { kind: 'try', id: `try_${copyId}` },
      project,
      main: project.repoPath,
      path,
      signal,
    });
    if ('failed' in prepared)
      return failed(`The copy could not be filled: ${words(prepared.error)}`);
    if (prepared.installed.kind === 'failed')
      return failed('The install in the copy failed', prepared.installed.tail);
    return { ok: true, journal };
  } catch (error) {
    return failed(words(error));
  }
}

/**
 * Tears a journalled copy down (when it ran an app) and removes it; the journal goes only once the copy has.
 * `aborted` when the signal ended the teardown, which then runs again at the next start.
 */
export async function retireCut(
  deps: CutDeps,
  journal: CopyJournal,
  options: {
    readonly tearDown: boolean;
    readonly signal: AbortSignal;
    /** Set in the teardown command's environment, after the project's own. */
    readonly env?: Readonly<Record<string, string>>;
  },
): Promise<'removed' | 'aborted'> {
  let project: ProjectDto | null = null;
  try {
    project = getProject(deps.state.db, journal.projectId);
  } catch (error) {
    deps.logger.warn(
      { copyId: journal.copyId, err: words(error) },
      'a made copy’s project is gone; its journal is dropped',
    );
  }
  if (project !== null) {
    if (options.tearDown && journal.teardownCommand !== null && existsSync(journal.path)) {
      try {
        const torn = await deps.copyTeardown.run({
          project: projectAtCheckout(project, journal.path),
          batchId: null,
          copyId: journal.copyId,
          command: journal.teardownCommand,
          appPort: journal.port,
          ...(options.env === undefined ? {} : { env: options.env }),
          signal: options.signal,
        });
        if (torn.aborted) return 'aborted';
      } catch (error) {
        deps.logger.warn(
          { copyId: journal.copyId, err: words(error) },
          'a made copy’s teardown did not run',
        );
      }
    }
    forgetCopyStorageState(deps.dataDir, project.id, journal.copyId);
    await removeScratch(deps, project.repoPath, journal.branch, journal.path);
  }
  deps.state.write((ctx) => {
    deleteAppSetting(ctx, copyJournalKey(journal.copyId));
  });
  return 'removed';
}
