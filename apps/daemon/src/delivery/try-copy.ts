import { randomBytes } from 'node:crypto';
import {
  AppCommandIntent,
  CommandRunPlace,
  CommandTestStep,
  CopyId,
  copyNameFor,
  CopyName,
  ScreenTheme,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getProject,
  listActiveProjects,
  setAppSetting,
} from '@10db/db';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { WORKTREE_LOCK_PREFIX } from '../git';
import {
  firstRoutedPage,
  forgetCopyStorageState,
  runCopyApp,
  ShotOutcome,
  signIn,
  writeProofShot,
  type PageCamera,
  type SignInDeps,
} from '../pictures';
import type { PreviewLedger } from '../preview';
import { refreshProjectFile } from '../project-file';
import { copyAppPort } from '../sandbox';
import { TRY_PREFIX } from './branch-name';
import { projectAtCheckout } from './checkout';
import type { DeliveryContext } from './context';
import { removeScratch } from './scratch-gate';
import { seedAndInstall } from './worktree-prepare';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';

// Runs a project's app commands for real in a copy made for the purpose: start the app, sign in, take
// the signed-in page's picture, tear down, remove the copy. What the teardown and the removal need is
// journalled before the worktree is made, so a daemon that dies part way leaves nothing behind.

export type TryCopyDeps = Pick<
  DeliveryContext,
  'state' | 'git' | 'logger' | 'dependencies' | 'worktreeRoot' | 'copyTeardown'
> & {
  readonly signIn: SignInDeps;
  readonly camera: Pick<PageCamera, 'shoot'>;
  readonly daemonPort: () => number;
  /** Remembers what the start command leaves running; null where processes can't be watched. */
  readonly openLedger: () => PreviewLedger | null;
};

export type TryCopyResult =
  /** `route` is the signed-in page pictured; null for a project with no dev login. */
  | { readonly ok: true; readonly route: string | null }
  | {
      readonly ok: false;
      readonly step: CommandTestStep;
      readonly problem: string;
      readonly output: string;
    };

export interface TryCopyOptions {
  /** The commit the copy is cut at; the project folder's HEAD when not given. */
  readonly sha?: string;
  /** A dev login not saved yet, tried in place of the project's. */
  readonly devLoginCommand?: string;
}

export interface TryCopies {
  run(projectId: ProjectId, options?: TryCopyOptions): Promise<TryCopyResult>;
  /** The step the project's test is at; null when none runs. */
  stepOf(projectId: ProjectId): CommandTestStep | null;
  /** Why the project's last test could not be given a copy; null otherwise. */
  problemOf(projectId: ProjectId): string | null;
  /** The name of a running test's copy, for `TENDB_COPY_NAME`. */
  nameOf(copyId: CopyId): CopyName | null;
  /** Tears down and removes what a daemon that stopped part way left. */
  recover(): Promise<void>;
  /** Stops every test; what it had not torn down is left for the next start. */
  stop(): Promise<void>;
}

const Journal = z.object({
  copyId: CopyId,
  copyName: CopyName,
  branch: z.string().startsWith(TRY_PREFIX),
  path: z.string(),
  teardownCommand: z.string().nullable(),
  port: z.number().int(),
});
type Journal = z.infer<typeof Journal>;

const journalKey = (projectId: ProjectId): string => `try-copy:${projectId}`;

const BUSY = 'A test of these commands is already running';
const STOPPED = '10db stopped during the test';
const SENT_AWAY = 'The signed-in browser was sent away from the first page, as to a sign-in';

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const failed = (step: CommandTestStep, problem: string, output = ''): TryCopyResult => ({
  ok: false,
  step,
  problem,
  output,
});

export function createTryCopies(deps: TryCopyDeps): TryCopies {
  const db = deps.state.db;
  const stopping = new AbortController();
  /** What runs for each project, a test or the removal of a left one: one at a time. */
  const busy = new Map<ProjectId, Promise<unknown>>();
  const steps = new Map<ProjectId, CommandTestStep>();
  const problems = new Map<ProjectId, string>();
  const names = new Map<CopyId, CopyName>();

  const holding = <T>(projectId: ProjectId, work: () => Promise<T>): Promise<T> => {
    const running = work().finally(() => {
      busy.delete(projectId);
      steps.delete(projectId);
    });
    busy.set(
      projectId,
      running.catch(() => undefined),
    );
    return running;
  };

  /** Tears the journalled copy down and removes it; the journal goes only once the copy has. */
  async function retire(project: ProjectDto, journal: Journal, tearDown: boolean): Promise<void> {
    if (tearDown && journal.teardownCommand !== null && existsSync(journal.path)) {
      steps.set(project.id, CommandTestStep.Teardown);
      names.set(journal.copyId, journal.copyName);
      try {
        const torn = await deps.copyTeardown.run({
          project: projectAtCheckout(project, journal.path),
          batchId: null,
          copyId: journal.copyId,
          command: journal.teardownCommand,
          appPort: journal.port,
          signal: stopping.signal,
        });
        // A teardown the daemon's stop ended runs again at the next start.
        if (torn.aborted) return;
      } catch (error) {
        deps.logger.warn(
          { projectId: project.id, err: words(error) },
          "a test copy's teardown did not run",
        );
      }
    }
    forgetCopyStorageState(deps.signIn.dataDir, project.id, journal.copyId);
    await removeScratch(deps, project.repoPath, journal.branch, journal.path);
    deps.state.write((ctx) => {
      deleteAppSetting(ctx, journalKey(project.id));
    });
    names.delete(journal.copyId);
  }

  async function retireLeft(project: ProjectDto): Promise<void> {
    const left = Journal.safeParse(getAppSetting(db, journalKey(project.id)));
    if (left.success) await retire(project, left.data, true);
  }

  /**
   * Signs in at the copy's app and keeps the picture of the first page, which proves it. A dev login
   * not saved yet notes only its proof: a failed run of it would hide how the saved one last went.
   */
  async function prove(
    project: ProjectDto,
    journal: Journal,
    appUrl: NonNullable<ProjectDto['appUrl']>,
    unsaved: boolean,
  ): Promise<TryCopyResult> {
    const command = project.devLoginCommand;
    if (command === null) return { ok: true, route: null };
    steps.set(project.id, CommandTestStep.SignIn);
    const { ran, ...unrecorded } = deps.signIn;
    const signInDeps: SignInDeps = unsaved ? unrecorded : deps.signIn;
    const signedIn = await signIn(signInDeps, project, stopping.signal, {
      appUrl,
      copy: { copyId: journal.copyId, folder: journal.path, appUrl },
    });
    if (!signedIn.ok) return failed(CommandTestStep.SignIn, signedIn.problem, signedIn.output);
    const route = firstRoutedPage(project);
    const [viewport] = project.screens.viewports;
    const [theme] = project.screens.themes;
    const shot = await deps.camera.shoot({
      appUrl,
      route,
      viewport: viewport ?? { width: 1440, height: 900 },
      theme: theme ?? ScreenTheme.Default,
      storageState: signedIn.state,
      devUi: null,
      signal: stopping.signal,
    });
    if (shot.outcome === ShotOutcome.Clean && shot.png !== null) {
      writeProofShot(deps.signIn.dataDir, project.id, shot.png);
      if (unsaved)
        ran?.(project.id, AppCommandIntent.SignIn, command, {
          ok: true,
          where: CommandRunPlace.Copy,
          problem: null,
          output: '',
        });
      return { ok: true, route };
    }
    const problem =
      shot.outcome === ShotOutcome.Elsewhere
        ? SENT_AWAY
        : `Signed in, but ${route} could not be loaded: ${shot.reason ?? shot.outcome}`;
    signInDeps.ran?.(project.id, AppCommandIntent.SignIn, command, {
      ok: false,
      where: CommandRunPlace.Copy,
      problem,
      output: '',
    });
    return failed(CommandTestStep.SignIn, problem);
  }

  async function test(projectId: ProjectId, options: TryCopyOptions): Promise<TryCopyResult> {
    await refreshProjectFile(deps, projectId);
    const saved = getProject(db, projectId);
    await retireLeft(saved);
    // Pressing Test is the builder's own word to run the start command in a copy.
    const project: ProjectDto = {
      ...saved,
      copiesRunApp: true,
      devLoginCommand: options.devLoginCommand ?? saved.devLoginCommand,
    };
    if (project.appStartCommand === null)
      return failed(CommandTestStep.Start, 'The project has no app start command');
    steps.set(projectId, CommandTestStep.Copy);
    const copyId = CopyId.parse(randomBytes(6).toString('hex'));
    const branch = `${TRY_PREFIX}${copyId.slice(-6)}`;
    const main = project.repoPath;
    const path = worktreePathFor(madeWorktreeRoot(deps.worktreeRoot), project, branch);
    const journal: Journal = {
      copyId,
      copyName: copyNameFor(
        { projectName: project.name, title: 'command test', copyId },
        new Set(),
      ),
      branch,
      path,
      teardownCommand: project.copyTeardownCommand,
      port: copyAppPort(copyId),
    };
    deps.state.write((ctx) => {
      setAppSetting(ctx, journalKey(projectId), journal);
    });
    names.set(copyId, journal.copyName);
    // Read as a call: each step may run past the daemon's stop.
    const stopped = (): boolean => stopping.signal.aborted;
    let started = false;
    let ledger: PreviewLedger | null = null;
    let release: (() => Promise<void>) | undefined;
    try {
      await deps.git.addWorktree({
        repo: main,
        path,
        branch,
        startPoint: options.sha ?? (await deps.git.head(main)),
        lockReason: `${WORKTREE_LOCK_PREFIX}try_${copyId}`,
      });
      const prepared = await seedAndInstall(deps, {
        owner: { kind: 'try', id: `try_${copyId}` },
        project,
        main,
        path,
        signal: stopping.signal,
      });
      if ('failed' in prepared)
        return failed(
          CommandTestStep.Copy,
          `The copy could not be filled: ${words(prepared.error)}`,
        );
      if (prepared.installed.kind === 'failed')
        return failed(
          CommandTestStep.Copy,
          'The install in the copy failed',
          prepared.installed.tail,
        );
      if (stopped()) return failed(CommandTestStep.Copy, STOPPED);
      steps.set(projectId, CommandTestStep.Start);
      started = true;
      ledger = deps.openLedger();
      const watch = ledger;
      const app = await runCopyApp(
        deps.signIn,
        project,
        { copyId, folder: path, appUrl: null },
        deps.daemonPort(),
        stopping.signal,
        {
          port: journal.port,
          envFiles: [],
          // Left running only when something can end it.
          ...(watch === null
            ? {}
            : {
                onSpawn: (pid: number) => {
                  void watch.track(pid);
                },
              }),
        },
      );
      release = app.release;
      if (!app.ok) return failed(CommandTestStep.Start, app.problem, app.output);
      return await prove(
        project,
        journal,
        app.appUrl,
        options.devLoginCommand !== undefined && options.devLoginCommand !== saved.devLoginCommand,
      );
    } catch (error) {
      return failed(steps.get(projectId) ?? CommandTestStep.Copy, words(error));
    } finally {
      try {
        // A stopping daemon leaves the journal, and the next start tears down and removes.
        if (!stopped()) await retire(project, journal, started);
      } catch (error) {
        deps.logger.warn({ projectId, path, err: words(error) }, 'a test copy not removed');
      } finally {
        await ledger?.end();
        // The run's temp dir goes only once nothing it started is left running.
        if (ledger?.pending() !== true) await release?.();
      }
    }
  }

  return {
    run(projectId, options = {}) {
      if (busy.has(projectId)) return Promise.resolve(failed(CommandTestStep.Copy, BUSY));
      problems.delete(projectId);
      return holding(projectId, async () => {
        const result = await test(projectId, options);
        if (!result.ok && result.step === CommandTestStep.Copy)
          problems.set(projectId, result.problem);
        return result;
      });
    },
    stepOf: (projectId) => steps.get(projectId) ?? null,
    problemOf: (projectId) => problems.get(projectId) ?? null,
    nameOf: (copyId) => names.get(copyId) ?? null,
    async recover() {
      for (const project of listActiveProjects(db)) {
        if (busy.has(project.id) || !existsSync(project.repoPath)) continue;
        await holding(project.id, () => retireLeft(project)).catch((error: unknown) => {
          deps.logger.warn({ projectId: project.id, err: words(error) }, 'a test copy not removed');
        });
      }
    },
    async stop() {
      stopping.abort();
      await Promise.all(busy.values());
    },
  };
}
