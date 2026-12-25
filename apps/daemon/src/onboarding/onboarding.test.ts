import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  OnboardingState,
  OnboardingStopReason,
  OnboardingWhy,
  ProjectFileActions,
  RunHostReason,
  type TaskId,
  AgentCopyState,
} from '@10db/contracts';
import {
  getAppSetting,
  listAppSettings,
  listPermissionRules,
  openOnboardingTasks,
  patchProject,
  removeTaskFromBoard,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { tempDir } from '../../test/fixtures';
import { AgentTool, toolReadyOn } from '../environment';
import { createFolderHold } from '../folder-hold';
import {
  allowHostsForBuilder,
  allowNetworkHost,
  keepSetupHosts,
  listNetworkHosts,
  removedNetworkHosts,
  removeNetworkHost,
} from '../permissions';
import type { ListedContainer, ParkEngine } from '../sandbox';
import type { GateRunner } from '../verify';
import { silentLogger } from '../log';
import {
  baseHasFile,
  createOnboarding,
  createProver,
  createRepair,
  createRunHosts,
  leftoversOf,
} from './index';
import { onboardingRef } from './branch';
import { NO_PROOF_SENTENCE } from './onboarding';
import type { Repair } from './repair';
import { readRecord, writeRecord } from './run-record';

let h: DeliveryHarness;
let notes: string;
/** The base's 10db.json, with `setup` as its setup command. */
function seedFile(setup: string, app = 'make up', signIn?: string): void {
  h.teammatePush(
    'main',
    '10db.json',
    JSON.stringify({
      actions: {
        setup: { name: 'Set up', command: setup },
        app: { name: 'Start the app', command: app },
        ...(signIn === undefined ? {} : { signIn: { name: 'Sign in', command: signIn } }),
      },
    }),
  );
}

beforeEach(() => {
  ended.length = 0;
  teardowns.length = 0;
  notes = tempDir('onboarding-notes').path;
  h = createDeliveryHarness({ delivery: 'local' }, { trigger: false });
  // What origin's base holds is what Notice reads: a file with a setup and an app, a Makefile with a teardown.
  seedFile(`echo ran >> '${notes}/setup.log'`);
  h.teammatePush(
    'main',
    'Makefile',
    [
      'up:',
      '\t@echo http://127.0.0.1:$$PORT',
      'copy-teardown:',
      `\t@echo torn > '${notes}/torn'`,
      '',
    ].join('\n'),
  );
  h.git$('fetch', 'origin');
});
afterEach(() => {
  h.close();
});

const worktrees = (): string[] =>
  [...h.git$('worktree', 'list', '--porcelain').matchAll(/^worktree (.+)$/gm)].map(
    (m) => m[1] ?? '',
  );

/** What each daemon told of the runs that ended: told after the picture and the ref are kept. */
const ended: string[] = [];
/** The project each teardown named to the gate and the Docker switch it asked for. */
const teardowns: { id: string | undefined; docker: boolean | undefined }[] = [];

/**
 * Stands in for the sandbox's proxy: a command that names one of the `hosts` fails, refused it, unless the
 * run's rules allow the host. Everything else runs as it is.
 */
function sandboxRefusing(inner: GateRunner, hosts: string[], quiet: string[]): GateRunner {
  return {
    run: async (request) => {
      // A host a command is refused without failing for it, as a telemetry call is.
      const unheeded = quiet.filter((host) => request.command.includes(host));
      if (unheeded.length > 0) {
        const result = await inner.run(request);
        return { ...result, blockedHosts: unheeded };
      }
      const refused = hosts.filter(
        (host) =>
          request.command.includes(host) &&
          !request.rules.some(
            (rule) => rule.toolName === 'SandboxNetworkAccess' && rule.pattern === host,
          ),
      );
      if (refused.length === 0) return inner.run(request);
      return {
        blockedHosts: refused,
        exitCode: 3,
        durationMs: 1,
        tail: '',
        logPath: request.logPath,
        timedOut: false,
        aborted: false,
      };
    },
  };
}
/** A setup session on a Mac where 10db's copy of Claude Code was refused; its lane is never run. */
const repairWithoutClaude = () =>
  createRepair({
    state: h.state,
    git: h.git,
    runner: { cancel: () => Promise.resolve() },
    accounts: { pauseOf: () => null },
    toolReady: (harness) =>
      toolReadyOn(
        { statuses: () => [{ tool: AgentTool.Claude, state: AgentCopyState.Refused, path: null }] },
        harness,
      ),
    waitOf: () => undefined,
    onWorkQueued: () => undefined,
    worktreeRoot: h.worktreeRoot,
    clock: h.ctx.clock,
    logger: silentLogger,
  });

/** Services over the harness's store, as one daemon start builds them. */
function daemon(
  camera: FakeCamera,
  /** The container engine the copies' stacks run on; null has none. */
  engine: Pick<ParkEngine, 'list'> | null = null,
  extra: {
    readonly repair?: Repair;
    readonly refusesDocker?: (command: string) => boolean;
    readonly refused?: string[];
    readonly refusedQuietly?: string[];
    /** The hosts the judge lets through for a run, whichever are asked about. */
    readonly judged?: string[];
  } = {},
) {
  const runHosts = createRunHosts();
  const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
    camera,
    ...(engine === null
      ? {}
      : {
          copyContainers: {
            list: engine.list,
            stop: () => Promise.resolve(),
            start: () => Promise.resolve('started' as const),
            starting: () => Promise.resolve(false),
          },
        }),
    onGate: (request) => {
      if (request.command === 'make copy-teardown')
        teardowns.push({ id: request.project.id, docker: request.project.sandboxDocker });
    },
    wrapGate: (inner) =>
      runHosts.gate(sandboxRefusing(inner, extra.refused ?? [], extra.refusedQuietly ?? [])),
    ...(extra.refusesDocker === undefined ? {} : { refusesDocker: extra.refusesDocker }),
  });
  const onboarding = createOnboarding({
    ...(extra.repair === undefined ? {} : { repair: extra.repair }),
    state: h.state,
    git: h.git,
    clock: h.ctx.clock,
    logger: silentLogger,
    dataDir: h.dataDir,
    delivery: {
      gh: h.gh,
      folderHold: createFolderHold({ state: h.state, bus: h.bus }),
      networkEnv: () => h.ctx.networkEnv(),
      limits: h.ctx.limits,
    },
    ended: (_projectId, run) => {
      if (run !== null) ended.push(run.state);
    },
    runtime,
    prover: createProver({
      runHosts,
      baseHas: (project) => baseHasFile(h.git, project),
      removedHosts: (projectId) => removedNetworkHosts(h.store.db, projectId),
      ...(extra.judged === undefined
        ? {}
        : {
            decideUnlisted: (hosts: readonly string[]) =>
              Promise.resolve(hosts.filter((host) => extra.judged?.includes(host))),
          }),
      runtime,
      // The Mac's processes are not ours: nothing is listening and nothing works in the copy.
      leftovers: (copy) => leftoversOf({ lsof: () => Promise.resolve('') }, copy),
      clock: h.ctx.clock,
    }),
  });
  return { runtime, onboarding };
}

async function until(read: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!read()) {
    if (Date.now() > deadline)
      throw new Error(
        `timed out waiting for ${what}: ${JSON.stringify(readRecord(h.store.db, h.project.id))}`,
      );
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const stateOf = (): string | undefined => readRecord(h.store.db, h.project.id)?.state;

describe('Prove through the real runtime and a real repository', () => {
  it('proves a draft in a made copy, keeps it on its ref, leaves nothing, and proves again after a restart', async () => {
    // A daemon that dies while its proof waits on the first page's picture.
    const camera = new FakeCamera();
    camera.hold();
    const first = daemon(camera);
    first.onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => camera.holding, 'the first page to be shot');
    expect(stateOf()).toBe(OnboardingState.Proving);
    expect(worktrees()).toHaveLength(2);

    // The next daemon sweeps the copy the dead one journalled, and picks the run up where it was.
    const second = daemon(camera);
    await second.runtime.sweep();
    expect(worktrees()).toHaveLength(1);
    expect(listAppSettings(h.store.db, 'app-copy:')).toHaveLength(0);
    await second.onboarding.recover();
    await until(() => ended.includes(OnboardingState.Proved), 'the proof');

    expect(
      second.onboarding.statuses().find((status) => status.projectId === h.project.id)
        ?.copyStartAvailable,
    ).toBe(true);
    const run = second.onboarding.get(h.project.id);
    if (run === null) throw new Error('no run');
    expect(run.proof?.worked.cleanUp).toBe('nothing left after teardown');
    // The ref holds the draft the copy ran, on the base, as the one file.
    const onRef = JSON.parse(h.git$('show', `${onboardingRef(h.project.id)}:10db.json`)) as {
      actions: unknown;
    };
    expect(ProjectFileActions.parse(onRef.actions)).toEqual(run.draft);
    expect(run.draft.teardown?.command).toBe('make copy-teardown');
    expect(run.branchChanges).toEqual(['10db.json']);
    // The picture is the builder's alone, and the copy and its journal are gone.
    expect(second.onboarding.picture(h.project.id)).not.toBeNull();
    expect(worktrees()).toHaveLength(1);
    expect(listAppSettings(h.store.db, 'app-copy:')).toHaveLength(0);
    // The setup ran once in each cut, as a draft's: no run of it is kept as the project's own.
    expect(readFileSync(join(notes, 'setup.log'), 'utf8').trim().split('\n')).toHaveLength(2);
    expect(getAppSetting(h.store.db, `command-run:${h.project.id}:setup`)).toBeUndefined();
    // The teardown ran in the copy.
    expect(existsSync(join(notes, 'torn'))).toBe(true);

    camera.release();
    await first.onboarding.stop();
  });

  it('fails a setup on its own row and still tears down what it started', async () => {
    seedFile(`echo started > '${notes}/db'; exit 3`);
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera());
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.step).toBe('setup');
    expect(run?.rows.find((row) => row.step === 'setup')?.state).toBe('failed');
    // The setup had started something, so the copy's teardown ran, and the copy is gone.
    expect(existsSync(join(notes, 'db'))).toBe(true);
    expect(existsSync(join(notes, 'torn'))).toBe(true);
    expect(worktrees()).toHaveLength(1);

    // One task a run, and a new one once the builder removed it.
    const opened = onboarding.openAsTask(h.project.id);
    expect(onboarding.openAsTask(h.project.id)).toBe(opened);
    h.state.write((ctx) => removeTaskFromBoard(ctx, opened));
    const again = onboarding.openAsTask(h.project.id);
    expect(again).not.toBe(opened);
    expect(onboarding.openAsTask(h.project.id)).toBe(again);
  });

  it('names the step a repair died on, not the reading of the repository, after a restart', async () => {
    seedFile('exit 3');
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera());
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');
    // As a daemon that stopped while repairing left it, its session's lane never cut.
    const failed = readRecord(h.store.db, h.project.id);
    if (failed === null) throw new Error('no record');
    h.state.write((ctx) => {
      writeRecord(ctx, {
        ...failed,
        state: OnboardingState.Repairing,
        endedAt: null,
        repair: { taskId: 'tsk_0190a000-0000-7000-8000-000000000000' as TaskId, wait: null },
        rows: failed.rows.map((row) =>
          row.step === 'setup' ? { ...row, state: 'fixing' as const } : row,
        ),
      });
    });

    await onboarding.recover();

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.step).toBe('setup');
    expect(run?.failure?.sentence).toBe(NO_PROOF_SENTENCE);
  });

  it('refuses a setup whose teardown may delete a volume of the builder’s own stack before anything runs', async () => {
    h.teammatePush(
      'main',
      'docker-compose.yml',
      'services:\n  db:\n    image: postgres\nvolumes:\n  pgdata:\n    name: shop-pgdata\n',
    );
    // The recipe only reads as a removal: `:` ignores its arguments.
    h.teammatePush(
      'main',
      'Makefile',
      `up:\n\t@echo http://127.0.0.1:$$PORT\ncopy-teardown:\n\t@echo torn > '${notes}/torn'\n\t@: docker compose -p "$(TENDB_COPY_NAME)" down -v\n`,
    );
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera());
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.length > 0, 'the end');

    expect(onboarding.get(h.project.id)?.failure).toMatchObject({
      step: 'copy',
      sentence: expect.stringContaining('may delete shop-pgdata') as string,
    });
    expect(existsSync(join(notes, 'setup.log'))).toBe(false);
    expect(existsSync(join(notes, 'torn'))).toBe(false);
  });

  /** Marks a command the sandbox refuses Docker. */
  const NO_DOCKER = '# no-docker';
  it.each([
    {
      what: "a start whose own output talks about Docker is the project's",
      file: { app: 'echo Allow Docker in Settings; exit 1' },
      repairs: true,
    },
    {
      what: "a setup refused Docker is the machine's",
      file: { setup: `true ${NO_DOCKER}` },
      repairs: false,
    },
    {
      what: "a start refused Docker is the machine's",
      file: { app: `make up ${NO_DOCKER}` },
      repairs: false,
    },
    {
      what: "a sign-in refused Docker is the machine's",
      file: { signIn: `true ${NO_DOCKER}` },
      repairs: false,
    },
  ])('$what', async ({ file, repairs }) => {
    const { setup, app, signIn }: { setup?: string; app?: string; signIn?: string } = file;
    seedFile(setup ?? 'true', app, signIn);
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera(), null, {
      repair: repairWithoutClaude(),
      refusesDocker: (command) => command.includes(NO_DOCKER),
    });
    onboarding.start(h.project.id, OnboardingWhy.WorkItOut, { repair: true });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    // Only a failure of the project's reaches the repair, which says why it can't run here.
    expect(onboarding.get(h.project.id)?.failure?.repairBlocked).toEqual(
      repairs ? expect.stringContaining("isn't installed and ready") : null,
    );
    expect(openOnboardingTasks(h.store.db, h.project.id)).toHaveLength(0);
  });

  it('says an app was set up before once it has proved, whatever a later setup does', async () => {
    const { onboarding } = daemon(new FakeCamera());
    const setUpBefore = (): boolean | undefined =>
      onboarding.statuses().find((status) => status.projectId === h.project.id)?.setUpBefore;
    const setUp = async (command: string, end: OnboardingState): Promise<void> => {
      seedFile(command);
      h.git$('fetch', 'origin');
      ended.length = 0;
      onboarding.start(h.project.id, OnboardingWhy.WorkItOut, { repair: false });
      await until(() => ended.includes(end), `a run that ends ${end}`);
    };

    await setUp('exit 3', OnboardingState.Failed);
    expect(setUpBefore()).toBe(false);
    await setUp('true', OnboardingState.Proved);
    expect(setUpBefore()).toBe(true);
    // Set Up Again starts a fresh record: after it fails, and while the next one runs, the fact stays.
    await setUp('exit 3', OnboardingState.Failed);
    expect(setUpBefore()).toBe(true);
    onboarding.start(h.project.id, OnboardingWhy.WorkItOut, { repair: false });
    expect(setUpBefore()).toBe(true);
    // The builder's Stop is recorded as a typed reason, which keeps its end off the Inbox and notifications.
    expect((await onboarding.halt(h.project.id))?.failure?.stopReason).toBe(
      OnboardingStopReason.ByYou,
    );
  });

  it('proves an unpushed folder landing again when the base moves, and offers no second Commit', async () => {
    h.git$('merge', '--ff-only', 'origin/main');
    const { onboarding } = daemon(new FakeCamera());
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Proved), 'the proof');
    const { commit, draft } = await onboarding.commit(h.project.id, new AbortController().signal);
    expect(commit).toMatchObject({ kind: 'folder', merged: false });

    // Not pushed. Origin's base moves over a file the setup was read from, in a way that would draft a sign-in.
    h.teammatePush(
      'main',
      'Makefile',
      'up:\n\t@true\ncopy-teardown:\n\t@true\ndev-login:\n\t@true\n',
    );
    h.git$('fetch', 'origin');
    ended.length = 0;
    onboarding.baseRead(h.project.id, { fileChanged: false, paths: ['Makefile'] });
    expect(stateOf()).toBe(OnboardingState.Noticing);
    // Copies keep what the landed commit names while it is proved again.
    expect(onboarding.proposal(h.project.id)?.sha).toBe(commit?.sha);
    expect(onboarding.landedCommit(h.project.id)).toBe(commit?.sha);
    await until(() => ended.length > 0, 'the second proof');

    expect(onboarding.get(h.project.id)).toMatchObject({
      state: OnboardingState.Committed,
      attempt: 2,
      commit,
      draft,
    });
    expect(onboarding.proposal(h.project.id)?.sha).toBe(commit?.sha);
  });

  /** The builder's `infra` stack; when `taken`, it runs from the copy once the copy's setup has run. */
  const infraEngine = (taken: boolean): Pick<ParkEngine, 'list'> => ({
    list: () => {
      const copy = taken && existsSync(join(notes, 'setup.log')) ? worktrees()[1] : undefined;
      const infra: ListedContainer = {
        id: copy === undefined ? 'infra-1' : 'infra-2',
        names: ['/infra-db-1'],
        image: 'postgres',
        binds: [],
        composeDir: copy ?? h.repo,
        composeProject: 'infra',
        socket: '/engine.sock',
      };
      return Promise.resolve({ containers: [infra], failed: [] });
    },
  });

  it('never tears down a stack a start took over when it is stopped or its daemon dies', async () => {
    // Stopped by the builder while the first page is being shot.
    const camera = new FakeCamera();
    camera.hold();
    const stopped = daemon(camera, infraEngine(true));
    stopped.onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => camera.holding, 'the first page to be shot');
    await stopped.onboarding.halt(h.project.id);
    expect(worktrees()).toHaveLength(1);
    expect(teardowns).toEqual([]);

    // The daemon dies there instead: the next one's sweep has only the copy's journal to go by.
    rmSync(join(notes, 'setup.log'));
    const second = new FakeCamera();
    second.hold();
    const dead = daemon(second, infraEngine(true));
    dead.onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => second.holding, 'the next first page to be shot');
    await daemon(second, infraEngine(true)).runtime.sweep();
    expect(worktrees()).toHaveLength(1);
    expect(teardowns).toEqual([]);
    second.release();
    await dead.onboarding.stop();
  });

  it('tears down with no Docker when a start only reused a stack that was there', async () => {
    h.state.write((w) => patchProject(w, h.project.id, { sandboxDocker: true }));
    const { onboarding } = daemon(new FakeCamera(), infraEngine(false));
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Proved), 'the proof');
    // It names no project: the daemon gives a run that does the project's own switch, which is on.
    expect(teardowns).toEqual([{ id: undefined, docker: false }]);
    expect(existsSync(join(notes, 'torn'))).toBe(true);
  });

  it('removes a copy whose start took over a stack without running its teardown', async () => {
    const { onboarding } = daemon(new FakeCamera(), infraEngine(true));
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.step).toBe('copy');
    expect(run?.failure?.sentence).toContain('took over your infra stack');
    // The teardown would resolve to the builder's own stack: it never ran, and the copy is still removed.
    expect(existsSync(join(notes, 'torn'))).toBe(false);
    expect(worktrees()).toHaveLength(1);
    const record = readRecord(h.store.db, h.project.id);
    expect(record?.tookOverAt).toBe(record?.sha);
  });
});

describe('A copy refused a host', () => {
  const HUB = 'registry-1.docker.io';
  const TELEMETRY = 'telemetry.example.com';

  it('allows the public download for this run only and proves again, storing no rule', async () => {
    seedFile(`echo pulling ${HUB}`);
    h.teammatePush('main', 'Dockerfile', 'FROM node\n');
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera(), null, { refused: [HUB] });
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Proved), 'the proof');

    const run = onboarding.get(h.project.id);
    expect(run?.runHosts.map((host) => host.host)).toContain(HUB);
    expect(run?.runHosts.every((host) => host.family === 'Docker Hub')).toBe(true);
    // The allowance lasted the run: no stored rule names it.
    expect(listPermissionRules(h.store.db, h.project.id, null)).toEqual([]);
  });

  it('keeps the public downloads of an unchanged run at once, and a judged host only on the builder’s Keep', async () => {
    const JUDGED = 'cdn.example.org';
    // The base already holds the draft, teardown included, so nothing is left to Commit.
    h.teammatePush(
      'main',
      '10db.json',
      JSON.stringify({
        actions: {
          setup: { name: 'Set up', command: `echo pulling ${HUB} ${JUDGED}` },
          app: { name: 'Start the app', command: 'make up' },
          teardown: { name: 'Remove the copy', command: 'make copy-teardown' },
        },
      }),
    );
    h.teammatePush('main', 'Dockerfile', 'FROM node\n');
    h.git$('fetch', 'origin');
    const { onboarding } = daemon(new FakeCamera(), null, {
      refused: [HUB, JUDGED],
      judged: [JUDGED],
    });
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Committed), 'the unchanged run');

    const run = onboarding.get(h.project.id);
    expect(run?.branchChanges).toEqual([]);
    expect(run?.runHosts.map((host) => [host.host, host.reason])).toEqual(
      expect.arrayContaining([
        [HUB, RunHostReason.PublicDownload],
        [JUDGED, RunHostReason.Judge],
      ]),
    );
    // The download family was kept as it ended; the judged host is no project rule yet.
    const hosts = (): string[] => listNetworkHosts(h.store.db, h.project.id).map((e) => e.host);
    expect(hosts()).toContain(HUB);
    expect(hosts()).not.toContain(JUDGED);

    onboarding.keepJudgedHosts(h.project.id);
    expect(
      listNetworkHosts(h.store.db, h.project.id).find((e) => e.host === JUDGED)?.source.kind,
    ).toBe('setup');
  });

  it('fails a host no family covers at once: named for the button, never allowed, never sent to a repair', async () => {
    // This machine is no host a project can be given, so no button is offered for it.
    seedFile('echo pulling evil.example.com localhost');
    h.git$('fetch', 'origin');
    let began = 0;
    // The setup session is a model lane, the boundary: it only counts that one was asked for.
    const repair: Repair = {
      blocked: () => null,
      begin: () => {
        began += 1;
        throw new Error('no session in this test');
      },
      steps: () => [],
      wait: () => null,
      end: () => Promise.resolve(),
      over: () => Promise.resolve({ kind: 'ended' }),
    };
    const { onboarding } = daemon(new FakeCamera(), null, {
      refused: ['evil.example.com', 'localhost'],
      repair,
    });
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: true });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.blockedHosts).toEqual(['evil.example.com']);
    expect(run?.runHosts).toEqual([]);
    expect(began).toBe(0);
    expect(listPermissionRules(h.store.db, h.project.id, null)).toEqual([]);
  });

  it.each([
    {
      // The start is refused a host and exits 0; the sign-in step then fails on the page with no command of its own.
      what: "a sign-in that fails before its own command runs offers none of the start's hosts",
      file: { setup: 'true', app: `make up # ${TELEMETRY}`, signIn: undefined },
      hosts: [],
      toLogin: true,
    },
    {
      what: 'a command refused a host it did not fail for goes to a repair, the host still offered',
      file: { setup: 'true', app: 'make up', signIn: `echo ${TELEMETRY}` },
      hosts: [TELEMETRY],
      toLogin: false,
    },
  ])('$what', async ({ file, hosts, toLogin }) => {
    seedFile(file.setup, file.app, file.signIn);
    h.git$('fetch', 'origin');
    const camera = new FakeCamera();
    if (toLogin) {
      // The first page sends the browser to a login route, which a project with no dev login can't pass.
      const shoot = camera.shoot.bind(camera);
      camera.shoot = async (input) => ({
        ...(await shoot(input)),
        landedUrl: `${input.appUrl}/login`,
      });
    }
    const { onboarding } = daemon(camera, null, {
      repair: repairWithoutClaude(),
      refusedQuietly: [TELEMETRY],
    });
    onboarding.start(h.project.id, OnboardingWhy.WorkItOut, { repair: true });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.blockedHosts).toEqual(hosts);
    // A repair was tried for: the stand-in says it can't run here.
    expect(run?.failure?.repairBlocked).toEqual(
      expect.stringContaining("isn't installed and ready"),
    );
  });

  it('never re-allows a host the builder removed, and shows the failure with it named', async () => {
    seedFile(`echo pulling ${HUB}`);
    h.teammatePush('main', 'Dockerfile', 'FROM node\n');
    h.git$('fetch', 'origin');
    allowNetworkHost(h.state, h.project.id, HUB);
    removeNetworkHost(h.state, h.project.id, HUB);
    const { onboarding } = daemon(new FakeCamera(), null, { refused: [HUB] });
    onboarding.start(h.project.id, OnboardingWhy.AddProject, { repair: false });
    await until(() => ended.includes(OnboardingState.Failed), 'the failure');

    const run = onboarding.get(h.project.id);
    expect(run?.failure?.blockedHosts).toEqual([HUB]);
    expect(run?.runHosts.map((host) => host.host)).not.toContain(HUB);
    // The round's line does not stay on the row that failed.
    expect(run?.rows.find((row) => row.step === 'setup')?.lastLine).toBe('');
    // The round's line does not stay on the row that failed.
    expect(run?.rows.find((row) => row.step === 'setup')?.lastLine).toBe('');
  });

  it('keeps a proved run’s hosts as setup rules, and the builder’s Allow as builder rules that clear a removal', () => {
    allowNetworkHost(h.state, h.project.id, HUB);
    removeNetworkHost(h.state, h.project.id, HUB);
    expect(removedNetworkHosts(h.store.db, h.project.id)).toEqual([HUB]);
    // Commit's keep skips a host the builder removed.
    keepSetupHosts(h.state, h.project.id, [HUB, 'auth.docker.io']);
    expect(listNetworkHosts(h.store.db, h.project.id).map((e) => [e.host, e.source.kind])).toEqual([
      ['auth.docker.io', 'setup'],
    ]);
    // The builder's own Allow is theirs, and brings the host back.
    allowHostsForBuilder(h.state, h.project.id, [HUB]);
    expect(removedNetworkHosts(h.store.db, h.project.id)).toEqual([]);
    expect(
      listNetworkHosts(h.store.db, h.project.id).find((e) => e.host === HUB)?.source.kind,
    ).toBe('builder');
  });
});
