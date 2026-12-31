import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  composeProjectFor,
  CopyId,
  copyNameFor,
  type ProjectDto,
  type ReviewLinkId,
  errorText,
} from '@10db/contracts';
import { deleteAppSetting, getProject, setAppSetting } from '@10db/db';
import {
  copyJournalKey,
  madeWorktreeRoot,
  projectAtCheckout,
  recordOrphanStack,
  removeScratch,
  seedAndInstall,
  STANDING_UNKNOWN,
  TRY_PREFIX,
  worktreePathFor,
  type CopyJournal,
  type DeliveryContext,
} from '../delivery';
import { WORKTREE_LOCK_PREFIX } from '../git';
import { forgetCopyStorageState, trackedEnvFilesAt } from '../pictures';
import { copyAppPort, removeCopyStack } from '../sandbox';
import { copyDocker } from './copy-docker';

// A copy the runtime makes for an app no lane or pass has a copy for: a worktree cut at a commit, installed,
// and journalled before it is made so a daemon that dies part way leaves a record the start-up sweep retires.

export type CutDeps = Pick<
  DeliveryContext,
  | 'state'
  | 'git'
  | 'logger'
  | 'dependencies'
  | 'worktreeRoot'
  | 'copyTeardown'
  | 'copyStacks'
  | 'copyContainers'
  | 'composeEngine'
  | 'inbox'
> & { readonly dataDir: string };

export interface CutInput {
  readonly project: ProjectDto;
  /** What the copy's name says it is for. */
  readonly title: string;
  /** The commit the copy is cut at. */
  readonly sha: string;
  /** The review link the copy serves, for a share. */
  readonly share?: { readonly linkId: ReviewLinkId; readonly generation: number };
  /** The copy proves a start, which may reach a stack that is not its own: its teardown is held to `standing`. */
  readonly proof?: boolean;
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
    teardownCommand: project.copyTeardownCommand,
    port: copyAppPort(copyId),
    share: input.share === undefined ? null : { ...input.share, ready: false },
    // Until the start notes what stood, nothing is known: a daemon that dies before then left a copy that ran nothing.
    standing: input.proof === true ? STANDING_UNKNOWN : null,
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
      // A share's copy is used by people outside: what the builder never committed is not theirs to see.
      ...(input.share === undefined ? {} : { packagesOnly: true }),
    });
    if ('failed' in prepared)
      return failed(`The copy could not be filled: ${errorText(prepared.error)}`);
    if (prepared.installed.kind === 'aborted') return failed('The copy was stopped');
    if (prepared.installed.kind === 'failed')
      return failed('The install in the copy failed', prepared.installed.tail);
    return { ok: true, journal };
  } catch (error) {
    return failed(errorText(error));
  }
}

/**
 * Removes the compose stack named for the copy that runs from its folder, volumes included. `kept` when it
 * could not be removed: the copy and its journal stay, and the next start tries again.
 */
async function removeOwnStack(
  deps: CutDeps,
  journal: CopyJournal,
  project: ProjectDto,
  parked: { forget(ids: readonly string[]): Promise<void> } | undefined,
): Promise<'removed' | 'none' | 'kept'> {
  if (deps.copyStacks === undefined || deps.composeEngine === undefined) return 'none';
  const stackProject = composeProjectFor(journal.copyId, journal.copyName);
  const profiled = project.repoFile?.copy != null;
  const removed = await removeCopyStack(
    { stacks: deps.copyStacks, compose: deps.composeEngine },
    { project: stackProject, folder: journal.path },
  );
  switch (removed.kind) {
    case 'none':
      return 'none';
    case 'removed':
      await parked?.forget(removed.ids);
      return 'removed';
    case 'engine_down':
      recordOrphanStack(deps.state, { copyId: journal.copyId, project: stackProject });
      // Only a profile says the copy has a stack; for any other project there may be nothing to remove.
      if (profiled)
        deps.inbox.notice({
          projectId: project.id,
          taskId: null,
          key: `copy-stack-engine-down:${journal.copyId}`,
          tone: 'warning',
          line: `Docker wasn't running, so 10db removed none of ${journal.copyName}'s containers`,
          body: `${journal.copyName}'s Docker stack was not removed. 10db removes it once Docker is running again.`,
        });
      return 'none';
    case 'failed':
      await parked?.forget(removed.ids);
      deps.logger.warn(
        { copyId: journal.copyId, failures: removed.failures },
        'a made copy’s stack was not removed',
      );
      // An engine that hangs or errors says nothing of a stack, and most projects have none: the copy still goes,
      // and the later sweep looks once the engine answers.
      if (!profiled && removed.unread === true) {
        recordOrphanStack(deps.state, { copyId: journal.copyId, project: stackProject });
        return 'none';
      }
      deps.inbox.notice({
        projectId: project.id,
        taskId: null,
        key: `copy-stack-not-removed:${journal.copyId}`,
        tone: 'warning',
        line: `${journal.copyName}'s Docker stack was not removed`,
        body: `10db kept the copy and will try again at its next start:\n${removed.failures.map((f) => `- ${f}`).join('\n')}`,
      });
      return 'kept';
  }
}

/**
 * Tears a journalled copy down (when it ran an app) and removes it; the journal goes only once the copy has.
 * A copy profile's stack is removed first, by its labels. `aborted` when the signal ended the teardown, which
 * then runs again at the next start; `kept` when the stack could not be removed, so the journal and folder
 * stay and the sweep tries again. A proof's teardown runs only as far as `copyDocker` lets it.
 */
export async function retireCut(
  deps: CutDeps,
  journal: CopyJournal,
  options: {
    readonly tearDown: boolean;
    readonly signal: AbortSignal;
    /** False for a teardown that is not a run of the project's own command; absent is true. */
    readonly recorded?: boolean;
    /**
     * The copy's parked stack. What the removal took away is forgotten, and what is left is started just
     * before the teardown command runs, which may run inside it.
     */
    readonly parked?: {
      forget(ids: readonly string[]): Promise<void>;
      wake(): Promise<unknown>;
    };
    /** Told the name of a stack the project's own teardown left up, or had no command for, once it is removed. */
    readonly onLeftStack?: (project: string) => void;
  },
): Promise<'removed' | 'aborted' | 'kept'> {
  let project: ProjectDto | null = null;
  try {
    project = getProject(deps.state.db, journal.projectId);
  } catch (error) {
    deps.logger.warn(
      { copyId: journal.copyId, err: errorText(error) },
      'a made copy’s project is gone; its journal is dropped',
    );
  }
  if (project !== null) {
    // Read before anything of the copy goes: its containers are what the answer is read from.
    const docker = await copyDocker(deps.copyContainers, journal);
    if (docker.kind !== 'own')
      deps.logger.info({ copyId: journal.copyId, docker }, 'a copy’s teardown is kept from Docker');
    const profiled = project.repoFile?.copy != null;
    if (options.tearDown && profiled) {
      const stack = await removeOwnStack(deps, journal, project, options.parked);
      if (stack === 'kept') return 'kept';
    }
    if (
      options.tearDown &&
      docker.kind !== 'taken' &&
      journal.teardownCommand !== null &&
      existsSync(journal.path)
    ) {
      const withheld = docker.kind === 'withheld';
      try {
        // A teardown kept from Docker reaches no container, and started ones would be left running.
        if (!withheld) await options.parked?.wake();
        const torn = await deps.copyTeardown.run({
          project: projectAtCheckout(project, journal.path),
          batchId: null,
          copyId: journal.copyId,
          command: journal.teardownCommand,
          appPort: journal.port,
          dotEnvReadable: await trackedEnvFilesAt(
            deps.git,
            journal.path,
            journal.sha ?? 'HEAD',
            journal.path,
          ),
          ...(options.recorded === false ? { recorded: false } : {}),
          ...(withheld ? { withoutDocker: true } : {}),
          signal: options.signal,
        });
        if (torn.aborted) return 'aborted';
      } catch (error) {
        deps.logger.warn(
          { copyId: journal.copyId, err: errorText(error) },
          'a made copy’s teardown did not run',
        );
      }
    }
    // The project's own command goes first, since it may run inside the stack; what it leaves, or all of it
    // where there is no command, would run on with its folder gone.
    if (options.tearDown && !profiled && project.sandboxDocker && docker.kind !== 'taken') {
      const stack = await removeOwnStack(deps, journal, project, options.parked);
      if (stack === 'kept') return 'kept';
      if (stack === 'removed')
        options.onLeftStack?.(composeProjectFor(journal.copyId, journal.copyName));
    }
    forgetCopyStorageState(deps.dataDir, project.id, journal.copyId);
    await removeScratch(deps, project.repoPath, journal.branch, journal.path);
  }
  deps.state.write((ctx) => {
    deleteAppSetting(ctx, copyJournalKey(journal.copyId));
  });
  return 'removed';
}
