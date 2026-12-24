import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppUrl,
  CopyId,
  OnboardingState,
  OnboardingWhy,
  VerifyStep,
  WorkstreamState,
  type AppVerdict,
} from '@10db/contracts';
import {
  latestWorkstreamOf,
  listEvidence,
  listInbox,
  listWorkstreams,
  openOnboardingTasks,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import type { FakeScriptBook } from '../sessions';
import { FakeGh } from '../../test/fake-gh';
import {
  FAKE_SRT,
  homeOutsideTemp,
  isolatedGitEnv,
  tempDir,
  waitFor,
  type TempDir,
} from '../../test/fixtures';
import { ShotOutcome } from '../pictures';
import type { AppHeld, AppRuntime } from '../app-runtime';
import { DEFAULT_DELIVERY_LIMITS } from '../delivery';
import { createFolderHold } from '../folder-hold';
import { createGit, memoryPinStore } from '../git';
import { silentLogger } from '../log';
import { createLaneSandbox, type LaneSessionInput } from '../sandbox';
import { onboardingRef } from './branch';
import {
  createOnboarding,
  createProver,
  createRunHosts,
  createRepair,
  onboardingTools,
} from './index';
import { readRecord } from './run-record';

const verdict = (failed: VerifyStep | null): AppVerdict => ({
  failed,
  problem: failed === null ? null : 'the dev login did not run',
  exitCode: null,
  tail: '',
  route: '/home',
  elapsedMs: 5,
  sha: null,
  at: '2026-12-09T08:00:00.000Z',
});

/** The app runtime's answer for a draft: it signs in only when the draft names a sign-in command. */
function runtimeFor(folder: string): Pick<AppRuntime, 'hold' | 'retire' | 'resources' | 'stop'> {
  return {
    hold: (target) => {
      const signsIn = target.kind === 'onboarding' && target.file?.signIn !== undefined;
      const held: AppHeld = signsIn
        ? {
            ok: true,
            lease: {
              appUrl: AppUrl.parse('http://127.0.0.1:4100'),
              copy: { copyId: CopyId.parse('abcdef012345'), folder, appUrl: null },
              port: 4100,
              ledgerPath: null,
              verdict: verdict(null),
              signedIn: true,
              session: { cookies: [], origins: [] },
              shot: {
                outcome: ShotOutcome.Clean,
                png: new Uint8Array([137, 80, 78, 71]),
                width: 1,
                height: 1,
                settled: true,
                settleReason: null,
                motionCells: [],
                fullPng: null,
                ariaText: null,
                liveBoxes: [],
                landedUrl: 'http://127.0.0.1:4100/home',
                overlayText: null,
                reason: null,
                cameraFailed: false,
              },
              release: () => undefined,
            },
          }
        : {
            ok: false,
            verdict: verdict(VerifyStep.SignInCommand),
            problem: 'the dev login did not run',
            ask: null,
            copyProblem: false,
            output: '',
          };
      return Promise.resolve(held);
    },
    retire: () => Promise.resolve(null),
    resources: () => ({ apps: [], inUseBytes: 0, budgetBytes: 1, totalBytes: 1 }),
    stop: () => Promise.resolve(null),
  };
}

const git$ = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { env: isolatedGitEnv(), encoding: 'utf8' }).trim();

describe.skipIf(process.env['TENDB_SANDBOX'] === '1')(
  'a repair session over the real runner',
  () => {
    let engine: TestEngine | null = null;
    let root: string | null = null;
    let home: TempDir | null = null;
    afterEach(async () => {
      await engine?.close();
      engine = null;
      if (root !== null) rmSync(root, { recursive: true, force: true });
      root = null;
      home?.cleanup();
      home = null;
    });

    it('runs with no Docker, commits a dev-login target, proves with prove_app and ends proved with its changes', async () => {
      root = realpathSync(mkdtempSync('/tmp/rpl-'));
      home = homeOutsideTemp('rpl');
      const dirs = ['t', 'r', 'l', 'w'].map((name) => join(root ?? '', name));
      for (const dir of dirs) mkdirSync(dir);
      const [tmpRoot = '', filesRoot = '', codexLanes = '', worktreeRoot = ''] = dirs;
      const git = createGit({ worktreeRoot, pins: memoryPinStore() });
      const real = createLaneSandbox({
        home: join(home.path),
        dataDir: join(root, 'd'),
        loginConfigDir: null,
        tmpRoot,
        filesRoot,
        codexLaneTempRoot: codexLanes,
        gitDirs: (path) => git.gitDirs(path),
        runtime: FAKE_SRT,
        worktreeRoot,
      });
      const inputs: LaneSessionInput[] = [];
      const title = (name: string): string => `10db works out ${name}'s app`;
      const book: FakeScriptBook = {};
      let onboarding: ReturnType<typeof createOnboarding> | null = null;
      engine = await createTestEngine(
        book,
        { sandboxDocker: true, name: 'Acme' },
        {
          git,
          worktreeRoot,
          builderHome: home.path,
          codexLaneTempRoot: codexLanes,
          laneSandbox: {
            judgeSetup: (project, setup, checkouts) => real.judgeSetup(project, setup, checkouts),
            forTakeover: (input) => real.forTakeover(input),
            async forSession(input) {
              inputs.push(input);
              return real.forSession(input);
            },
          },
        },
        {
          onboardingTools: (workstreamId) =>
            onboarding === null || engine === null
              ? []
              : onboardingTools({ db: engine.store.db, onboarding }, workstreamId),
        },
      );
      const live = engine;
      // The base: an app command and no sign-in. The proof fails at sign-in until the file names one.
      writeFileSync(
        join(live.repoPath, '10db.json'),
        JSON.stringify({ actions: { app: { name: 'Start the app', command: 'make up' } } }),
      );
      writeFileSync(join(live.repoPath, 'Makefile'), 'up:\n\t@echo http://127.0.0.1:$$PORT\n');
      git$(live.repoPath, 'add', '10db.json', 'Makefile');
      git$(live.repoPath, 'commit', '-q', '-m', 'add the app');

      const dev = {
        actions: {
          app: { name: 'Start the app', command: 'make up' },
          signIn: { name: 'Sign in', command: 'make dev-login' },
        },
      };
      book[title('Acme')] = [
        [
          { do: 'edit', path: '10db.json', text: `${JSON.stringify(dev)}\n` },
          {
            do: 'edit',
            path: 'Makefile',
            text: 'up:\n\t@echo http://127.0.0.1:$$PORT\ndev-login:\n\t@echo http://127.0.0.1:$$PORT/session\n',
          },
          {
            do: 'mcp',
            tool: 'commit',
            args: {
              opId: 'op-repair-1',
              paths: ['10db.json', 'Makefile'],
              message: 'add a dev login',
            },
          },
          { do: 'mcp', tool: 'prove_app', args: {} },
          { do: 'turn_complete' },
        ],
      ];
      const runtime = runtimeFor(live.repoPath);
      const repair = createRepair({
        state: live.state,
        git,
        runner: live.runner,
        accounts: live.accounts,
        waitOf: () => undefined,
        // What the scheduler does with a queued run.
        onWorkQueued: () => {
          for (const taskId of openOnboardingTasks(live.store.db, live.project.id)) {
            const run = latestWorkstreamOf(live.store.db, taskId);
            if (run?.state === 'QUEUED') live.launch(run.id);
          }
        },
        worktreeRoot,
        clock: live.clock,
        logger: silentLogger,
      });
      onboarding = createOnboarding({
        state: live.state,
        git,
        clock: live.clock,
        logger: silentLogger,
        dataDir: live.dataDir,
        repair,
        delivery: {
          gh: new FakeGh(),
          folderHold: createFolderHold({ state: live.state, bus: live.bus }),
          networkEnv: () => ({}),
          limits: DEFAULT_DELIVERY_LIMITS,
        },
        runtime,
        prover: createProver({
          runHosts: createRunHosts(),
          baseHas: () => Promise.resolve(() => false),
          runtime,
          leftovers: () => Promise.resolve([]),
          stacks: () => ({ before: () => Promise.resolve(), after: () => Promise.resolve(null) }),
          clock: live.clock,
        }),
      });
      onboarding.start(live.project.id, OnboardingWhy.WorkItOut, { repair: true });
      const deadline = Date.now() + 30_000;
      while (readRecord(live.store.db, live.project.id)?.state !== OnboardingState.Proved) {
        if (Date.now() > deadline) throw new Error('the run did not end proved');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      // No gate ran for the session.
      while (
        openOnboardingTasks(live.store.db, live.project.id).length > 0 ||
        git$(live.repoPath, 'worktree', 'list', '--porcelain').includes('work-out-app')
      ) {
        if (Date.now() > deadline + 10_000) throw new Error('the session did not end');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      for (const run of listWorkstreams(live.store.db, {}))
        expect(listEvidence(live.store.db, run.id).filter((e) => e.kind === 'gate')).toEqual([]);
      // The lane's sandbox and judge were told Docker is off, though the project has it on.
      expect(live.project.sandboxDocker).toBe(true);
      expect(inputs.length).toBeGreaterThan(0);
      expect(inputs.every((input) => input.project.sandboxDocker === false)).toBe(true);
      // The run ends proved with the session's changes, kept on the onboarding ref.
      const record = readRecord(live.store.db, live.project.id);
      expect(record?.branchChanges).toEqual(['10db.json', 'Makefile']);
      expect(record?.draft.signIn?.command).toBe('make dev-login');
      expect(git$(live.repoPath, 'show', `${onboardingRef(live.project.id)}:Makefile`)).toContain(
        'dev-login:',
      );
      // The session's worktree is gone and its branch stays, at the commit that was proved.
      expect(git$(live.repoPath, 'worktree', 'list', '--porcelain')).not.toContain('work-out-app');
      expect(git$(live.repoPath, 'rev-parse', '10db/work-out-app')).toBe(record?.tip);
      await onboarding.stop();
    });
  },
);

describe('a repair session that ends without a tool', () => {
  let engine: TestEngine | null = null;
  let root: TempDir | null = null;
  afterEach(async () => {
    await engine?.close();
    engine = null;
    root?.cleanup();
    root = null;
  });

  it('raises no card for its hidden task', async () => {
    root = tempDir('repair-end');
    const worktreeRoot = realpathSync(root.path);
    const git = createGit({ worktreeRoot, pins: memoryPinStore() });
    engine = await createTestEngine(
      { "10db works out Acme's app": [[{ do: 'turn_complete' }]] },
      { name: 'Acme' },
      { git, worktreeRoot },
    );
    const live = engine;
    const repair = createRepair({
      state: live.state,
      git,
      runner: live.runner,
      accounts: live.accounts,
      waitOf: () => undefined,
      onWorkQueued: () => {
        for (const taskId of openOnboardingTasks(live.store.db, live.project.id)) {
          const run = latestWorkstreamOf(live.store.db, taskId);
          if (run?.state === WorkstreamState.Queued) live.launch(run.id);
        }
      },
      worktreeRoot,
      clock: live.clock,
      logger: silentLogger,
    });
    const taskId = repair.begin(live.project.id, {
      failure: {
        step: 'sign_in',
        sentence: 'The sign-in failed',
        tail: '',
        repairBlocked: null,
        blockedHosts: [],
        headline: null,
        decide: null,
      },
      sha: git$(live.repoPath, 'rev-parse', 'HEAD'),
      draft: { app: { name: 'Start the app', command: 'make up' } },
    });
    const run = await waitFor(() => {
      const latest = latestWorkstreamOf(live.store.db, taskId);
      // Past its session and its checks: the runner holds it no longer.
      return latest !== undefined &&
        latest.state !== WorkstreamState.Queued &&
        !live.runner.isRunning(latest.id)
        ? latest
        : undefined;
    });
    // Read before the session is ended, whose cancel withdraws whatever card was open.
    expect(listInbox(live.store.db).map((item) => item.title)).toEqual([]);
    await repair.end(taskId);
    expect(latestWorkstreamOf(live.store.db, taskId)?.state).toBe(WorkstreamState.Cancelled);
    expect(run.state).toBe(WorkstreamState.Verifying);
  });
});
