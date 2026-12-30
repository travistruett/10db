import { execFileSync } from 'node:child_process';
import { onTestFinished } from 'vitest';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DecisionRule,
  InboxKind,
  projectHarness,
  WORKSTREAM_TRANSITIONS,
  type BatchId,
  type ExternalLink,
  type InboxItemDto,
  type NoticePostedData,
  type ProjectDto,
  type ProjectInput,
  type TaskDto,
  type TaskId,
  type TaskLanding,
  type WorkspaceMode,
  type WorkstreamId,
  type WorkstreamState,
} from '@10db/contracts';
import {
  createTestStore,
  getAccountRow,
  getWorkstreamRow,
  insertTask,
  listInbox,
  seedProject,
  setRuleAsking,
  setTaskStatus,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { readDefaultPersonas } from '@10db/harness';
import { ManualClock, type Clock } from '../src/clock';
import {
  createBaseUpdates,
  createBatchStarter,
  createDeliveryJobs,
  createNodeModulesTemplates,
  createShipper,
  createWorktreeDependencies,
  createCopyTeardown,
  createDevMigrate,
  createWorktreeGenerators,
  DEFAULT_DELIVERY_LIMITS,
  recoverBatches,
  subscribeShipTrigger,
  templatesRoot,
  type BaseUpdates,
  type BatchStarter,
  type DeliveryContext,
  type DeliveryJobs,
  type Shipper,
  copyIdForBatch,
} from '../src/delivery';
import type { PullRequestLanding } from '../src/delivery/pr-watch';
import type { ReviewDeps } from '../src/delivery/review-question';
import { createEventBus, createStateStore, type EventBus, type StateStore } from '../src/events';
import { createFolderHold } from '../src/folder-hold';
import { createGit, memoryPinStore, type Git, type GitTrustError, type PinStore } from '../src/git';
import { createInboxService, type InboxService } from '../src/inbox';
import type { LoadGuard } from '../src/load';
import { silentLogger } from '../src/log';
import { systemProcesses } from '../src/recovery';
import type { GateSandbox } from '../src/sandbox';
import { seedTeam } from '../src/team';
import { createGateRunner, type GateRunner } from '../src/verify';
import { measureForTests } from './catalogue';
import { seedProfiles } from './seed-profiles';
import { putBackKeptWork } from '../src/pass';
import { FakeGh } from './fake-gh';
import { noticesPosted } from './notices-posted';
import { captureLogs, type LogCapture } from './log-capture';
import {
  createTempClone,
  createTempRepoWithOrigin,
  githubOrigin,
  isolatedGitEnv,
  NETWORK_ENV,
  tempDir,
} from './fixtures';

/** A landing that does nothing: every ask is taken and no pull request's branch is busy. */
export const quietLanding: PullRequestLanding = {
  catchUp: () => undefined,
  restartCi: () => true,
  catchUpToBase: () => true,
  retryMerge: () => undefined,
  lineBusyNow: () => null,
  lineBusy: () => Promise.resolve({ kind: 'free' }),
};

/** A state a test moves a workstream to, along the shortest run of allowed transitions. */
type Settled = WorkstreamState;

/** A `pnpm` on its own PATH directory, recording calls and failing on request. */
function fakePnpm(root: string): FakePnpm {
  const dir = join(root, 'fake-pnpm');
  const bin = join(dir, 'bin');
  const log = join(dir, 'calls.log');
  const verdict = join(dir, 'verdict');
  const made = join(dir, 'made');
  mkdirSync(bin, { recursive: true });
  const script = join(bin, 'pnpm');
  writeFileSync(
    script,
    [
      '#!/bin/sh',
      `printf '%s | %s\\n' "$PWD" "$*" >> '${log}'`,
      `if [ -d '${made}' ]; then cp -R '${made}/.' "$PWD"; fi`,
      `n=$(wc -l < '${log}' | tr -d ' ')`,
      `if [ -d '${made}.'"$n" ]; then cp -R '${made}.'"$n"'/.' "$PWD"; fi`,
      `if [ -f '${verdict}.'"$n" ]; then cat '${verdict}.'"$n"; exit 1; fi`,
      `if [ -f '${verdict}.stderr' ]; then cat '${verdict}.stderr' >&2; fi`,
      `if [ -f '${verdict}' ]; then cat '${verdict}'; read -r code < '${verdict}.code'; exit "$code"; fi`,
      // A passing install always leaves a node_modules, as pnpm does, even with nothing to install.
      'mkdir -p node_modules',
      '',
    ].join('\n'),
  );
  chmodSync(script, 0o755);
  const fail = (exitCode: number, output: string, stderr: string | null): void => {
    writeFileSync(verdict, `${output}\n`);
    writeFileSync(`${verdict}.code`, `${String(exitCode)}\n`);
    if (stderr === null) rmSync(`${verdict}.stderr`, { force: true });
    else writeFileSync(`${verdict}.stderr`, `${stderr}\n`);
  };
  return {
    bin,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .split('\n')
            .filter((line) => line !== '')
        : [],
    failWith(exitCode, output) {
      fail(exitCode, output, null);
    },
    failsOnCall(call, output) {
      writeFileSync(`${verdict}.${String(call)}`, `${output}\n`);
    },
    blockedFrom(host) {
      fail(
        1,
        `ERR_PNPM_META_FETCH_FAIL GET https://${host}/pkg: request to https://${host}/pkg failed, reason: CONNECT tunnel failed, response 403`,
        `[SandboxDebug] Connection blocked to ${host}:443`,
      );
    },
    makes(files) {
      for (const [relative, content] of Object.entries(files)) {
        mkdirSync(dirname(join(made, relative)), { recursive: true });
        writeFileSync(join(made, relative), content);
      }
    },
    makesNothing() {
      rmSync(made, { recursive: true, force: true });
    },
    makesOnCall(call, files) {
      for (const [relative, content] of Object.entries(files)) {
        mkdirSync(dirname(join(`${made}.${String(call)}`, relative)), { recursive: true });
        writeFileSync(join(`${made}.${String(call)}`, relative), content);
      }
    },
    succeed() {
      rmSync(verdict, { force: true });
      rmSync(`${verdict}.code`, { force: true });
      rmSync(`${verdict}.stderr`, { force: true });
    },
  };
}

/**
 * Stands in for the gate sandbox a worktree's install runs under: it runs the command as it is, with
 * its env, in its checkout. The gate runner reads its stderr as a sandboxed run's, so a line the fake
 * pnpm prints as srt's proxy does names a blocked host.
 */
const installSandbox: GateSandbox = {
  forRun: (input) =>
    Promise.resolve({
      file: '/bin/sh',
      args: ['-c', input.command],
      env: input.env,
      cwd: input.project.repoPath,
      tmpDir: input.project.repoPath,
      commandEnv: {},
      commandLines: 1,
      dockerRefused: () => false,
      stopContainerWork: () => Promise.resolve(null),
      dispose: () => Promise.resolve(),
    }),
};

/** The shortest run of allowed transitions from `from` to `to`, as the runner would take it. */
export function pathBetween(from: WorkstreamState, to: WorkstreamState): WorkstreamState[] {
  const previous = new Map<WorkstreamState, WorkstreamState>();
  const queue: WorkstreamState[] = [from];
  for (let state = queue.shift(); state !== undefined; state = queue.shift()) {
    if (state === to) break;
    for (const next of WORKSTREAM_TRANSITIONS[state]) {
      if (next === from || previous.has(next)) continue;
      previous.set(next, state);
      queue.push(next);
    }
  }
  const path: WorkstreamState[] = [];
  for (let s: WorkstreamState | undefined = to; s !== undefined && s !== from; s = previous.get(s))
    path.unshift(s);
  if (path[0] === undefined || !WORKSTREAM_TRANSITIONS[from].includes(path[0]))
    throw new Error(`no path from ${from} to ${to}`);
  return path;
}
/** The `pnpm` a worktree's dependency install runs in the harness: it records its calls. */
export interface FakePnpm {
  /** The directory holding the `pnpm`. */
  readonly bin: string;
  /** Each call as `<directory> | <arguments>`, oldest first. */
  calls(): string[];
  /** Makes every later call print `output` and exit with `exitCode`. */
  failWith(exitCode: number, output: string): void;
  /** Makes only the `call`th call overall print `output` and exit 1. */
  failsOnCall(call: number, output: string): void;
  /**
   * Makes every later call fail as pnpm does when the sandbox's proxy refuses `host`: srt's debug line
   * on stderr, pnpm's error, exit 1.
   */
  blockedFrom(host: string): void;
  /** Makes every later call write these files (path relative to its directory, content) first, as an install writes `node_modules`. */
  makes(files: Readonly<Record<string, string>>): void;
  /** Undoes `makes`: later calls write nothing of their own. */
  makesNothing(): void;
  /** Makes only the `call`th call overall (1 is the first the harness ever saw) write these files, as `makes` does. */
  makesOnCall(call: number, files: Readonly<Record<string, string>>): void;
  /** Makes every later call succeed again. */
  succeed(): void;
}

export interface DeliveryHarness {
  readonly store: Store;
  readonly bus: EventBus;
  readonly state: StateStore;
  readonly inbox: InboxService;
  readonly git: Git;
  /** Every refusal the daemon's git raised, as its card handler would hear of it. */
  readonly gitRefusals: GitTrustError[];
  readonly gh: FakeGh;
  readonly jobs: DeliveryJobs;
  readonly ctx: DeliveryContext;
  /** Set `held` to stand in for a load, disk, drain or memory hold on new work. */
  readonly admission: { held: boolean };
  /** The delivery logger's lines: what daemon.log says about cuts, gates, pushes and PRs. */
  readonly logs: LogCapture;
  readonly starter: BatchStarter;
  /** The shipper; `restartShipper` replaces it with a new one, as a daemon restart does. */
  readonly shipper: Shipper;
  /**
   * Builds a new shipper on the same store and makes it `shipper`: what it held in memory is gone.
   * The ship trigger, when on, still calls the first one.
   */
  restartShipper(): Shipper;
  /** Sets the project's worktree-leftovers rule to ask, so a finished worktree's files raise today's card. */
  askBeforeSaving(): void;
  /** The current shipper's clock: advancing it lets a throttled catch-up run again. */
  readonly shipClock: ManualClock;
  /** Where the shipper writes PR bodies and gate logs. */
  readonly dataDir: string;
  /** The daemon's worktree root (its hashed level), a real path not made until the first cut. */
  readonly worktreeRoot: string;
  /** The checkouts the harness's git pinned, which a restarted git reads as the daemon's stored pins do. */
  readonly pins: PinStore;
  /** Where a finished worktree's only-here files are saved: a folder of the test's own, not made until a save. */
  readonly keptRoot: string;
  /** Workstreams whose runner is live, as the shipper's `isRunning` sees them. */
  readonly running: Set<WorkstreamId>;
  readonly project: ProjectDto;
  readonly repo: string;
  readonly origin: string;
  /** How many times delivery asked the scheduler to look for work. */
  readonly ticks: { count: number };
  readonly pnpm: FakePnpm;
  addTask(
    title: string,
    opts?: {
      readonly areas?: string[];
      readonly dependsOn?: TaskId[];
      readonly description?: string;
      readonly acceptanceCriteria?: string[];
      readonly landing?: TaskLanding;
      /** Where the task runs; else the project's default. */
      readonly workspaceMode?: WorkspaceMode;
      readonly why?: string;
      /** The tracker issue the task was made from. */
      readonly external?: ExternalLink;
    },
  ): TaskDto;
  /** Moves a workstream on from where it is, as the runner would; DONE also marks its task done. */
  settle(id: WorkstreamId, to: Settled): void;
  /** Commits a file on the checked-out branch, as the commit tool does for an agent. */
  commit(path: string, content?: string): string;
  /** One commit for all the files of a single change, such as a generated migration. */
  commitFiles(files: ReadonlyMap<string, string>): string;
  git$(...args: string[]): string;
  /** Runs git in `dir`, a copy or worktree of the repository, with the harness's isolated environment. */
  gitAt(dir: string, ...args: string[]): string;
  origin$(...args: string[]): string;
  /** Another clone commits `path` to `branch` on origin, as a teammate would; returns the new SHA. */
  teammatePush(branch: string, path: string, content?: string): string;
  teammatePushFiles(branch: string, files: ReadonlyMap<string, string>): string;
  /** Open flag cards, oldest first. */
  cards(): InboxItemDto[];
  /** Notices posted so far, oldest first. */
  notices(): NoticePostedData[];
  /** The single element of `items`; throws on none or several. */
  only<T>(items: readonly T[]): T;
  close(): void;
}

export function createDeliveryHarness(
  project: Partial<ProjectInput> = {},
  opts: {
    readonly gateTimeoutMs?: number;
    /** Left open when the test that made it ends, for a world a whole suite shares, which closes it itself. */
    readonly outlivesTest?: boolean;
    /** The fix tasks a failing ship gate may file; 0 keeps the batch FAILED with the gate's card. */
    readonly maxFixAttempts?: number;
    readonly networkTimeoutMs?: number;
    readonly pushTimeoutMs?: number;
    /** Added to the network calls' environment, such as an ssh command for a hanging transport. */
    readonly networkEnv?: Readonly<Record<string, string>>;
    readonly trigger?: boolean;
    /** The version the worktree install's pnpm says it is; unread when not given. */
    readonly pnpmVersion?: string;
    /** What the shipper reads to say a failed gate ran while the Mac was overloaded. */
    readonly load?: Pick<LoadGuard, 'overloadedSince'>;
    /** True while a waiting update drains the factory: no batch moves to shipping. */
    readonly holdShips?: () => boolean;
    /** Wraps the shipping gate's runner, as a test that needs a gate result the sandbox gives. */
    readonly shipGate?: (gate: GateRunner) => GateRunner;
    /** Wraps the shipper's base updates, as a test that needs an update the real copy can't give. */
    readonly shipBaseUpdates?: (updates: BaseUpdates) => BaseUpdates;
    /** Wraps the real git, as a test that needs a push GitHub's server fails. */
    readonly wrapGit?: (git: Git) => Git;
    /** The store's clock, so each write's `now` follows a watch's manual clock; the system's when not given. */
    readonly clock?: Pick<Clock, 'now'>;
    /** How many processes work inside a directory, in place of `lsof`; no process anywhere when not given. */
    readonly processesIn?: (path: string) => Promise<number | null>;
    /** What a copy's retirement asks to hold the pictures of its tasks; nothing is held when not given. */
    readonly holdCopyCaptures?: DeliveryContext['holdCopyCaptures'];
    /** The engines a failed copy's containers are stopped and started through; none when not given. */
    readonly copyContainers?: DeliveryContext['copyContainers'];
    /** Answers the batch's security pass; no findings when not given. The ask names the project's account. */
    readonly review?: ReviewDeps['adapter']['complete'];
  } = {},
): DeliveryHarness {
  const remote = createTempRepoWithOrigin();
  // origin is github.com, as the daemon pins it and gh is told it; network calls and the test's
  // own pushes go to the local bare repository instead.
  const network = githubOrigin(remote.repo.path, remote.origin.path);
  const storeClock = opts.clock;
  const { store, close } = createTestStore(
    storeClock === undefined ? undefined : () => storeClock.now(),
  );
  const bus = createEventBus();
  const state = createStateStore(store, bus);
  seedTeam(state, readDefaultPersonas());
  seedProfiles(state);
  measureForTests(state);
  const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  const gitRefusals: GitTrustError[] = [];
  const worktrees = tempDir('worktrees');
  const worktreeRoot = join(realpathSync(worktrees.path), 'level');
  const pins = memoryPinStore();
  const realGit = createGit({
    onRefused: (error) => gitRefusals.push(error),
    worktreeRoot,
    pins,
  });
  const git = opts.wrapGit?.(realGit) ?? realGit;
  const gh = new FakeGh();
  const jobs = createDeliveryJobs(silentLogger);
  const ticks = { count: 0 };
  const seeded = seedProject(store, {
    repoPath: remote.repo.path,
    gateCommand: 'true',
    delivery: 'pull_request',
    prTitlePrefix: 'feat(app)',
    defaultRigor: 'light',
    areas: [
      { name: 'api', globs: ['src/api/**'] },
      { name: 'ui', globs: ['src/ui/**'] },
    ],
    ...project,
  });
  const logs = captureLogs();
  const data = tempDir('delivery-data');
  const keptRoot = join(data.path, 'kept');
  const pnpm = fakePnpm(data.path);
  const installClock = new ManualClock();
  const worktreeTools = {
    gate: createGateRunner({ sandbox: installSandbox, logger: silentLogger }),
    clock: installClock,
    dataDir: data.path,
    sessionEnv: () => ({ PATH: `${pnpm.bin}:/usr/bin:/bin`, pnpm_config_store_dir: pnpm.bin }),
    resolvePnpm: () => Promise.resolve(join(pnpm.bin, 'pnpm')),
    ...(opts.pnpmVersion === undefined
      ? {}
      : { pnpmVersion: () => Promise.resolve(opts.pnpmVersion ?? null) }),
    rules: () => [],
    copyIdOf: (batchId: BatchId) => copyIdForBatch(state.db, batchId),
    checkouts: () => [remote.repo.path],
    timeoutMs: opts.gateTimeoutMs ?? 20_000,
    templates: createNodeModulesTemplates({
      root: templatesRoot(data.path),
      logger: logs.logger,
    }),
  };
  const folderHold = createFolderHold({ state, bus });
  const admission = { held: false };
  const ctx: DeliveryContext = {
    state,
    folderHold,
    git,
    gh,
    inbox,
    jobs,
    logger: logs.logger,
    clock: installClock,
    limits: {
      ...DEFAULT_DELIVERY_LIMITS,
      networkTimeoutMs: opts.networkTimeoutMs ?? 10_000,
      pushTimeoutMs: opts.pushTimeoutMs ?? 20_000,
      // The harness's clock never advances by itself, so a test waits for no retry.
      pushRetryWaitMs: 0,
      gateTimeoutMs: opts.gateTimeoutMs ?? 20_000,
      maxFixAttempts: opts.maxFixAttempts ?? DEFAULT_DELIVERY_LIMITS.maxFixAttempts,
    },
    networkEnv: () => ({ ...NETWORK_ENV, GIT_CONFIG_GLOBAL: network.global, ...opts.networkEnv }),
    held: () => admission.held,
    onWorkQueued: () => {
      ticks.count += 1;
    },
    // The daemon's own put-back of a taken-out task's saved work, as a start runs it.
    putBack: (input) =>
      putBackKeptWork({ state, git, inbox, jobs, logger: logs.logger, clock: installClock }, input),
    worktreeRoot,
    keptRoot,
    // The real `lsof` would see this machine's processes, so the harness has none unless a test says.
    processesIn: opts.processesIn ?? (() => Promise.resolve(0)),
    dependencies: createWorktreeDependencies(worktreeTools),
    generators: createWorktreeGenerators(worktreeTools),
    ...(opts.holdCopyCaptures ? { holdCopyCaptures: opts.holdCopyCaptures } : {}),
    ...(opts.copyContainers ? { copyContainers: opts.copyContainers } : {}),
    copyTeardown: createCopyTeardown({
      ...worktreeTools,
      logger: logs.logger,
    }),
    devMigrate: createDevMigrate({
      ...worktreeTools,
      logger: logs.logger,
      usesDocker: () => Promise.resolve(false),
    }),
  };
  const running = new Set<WorkstreamId>();
  const shipGate = createGateRunner({ sandbox: null, logger: silentLogger });
  let shipClock = new ManualClock();
  const makeShipper = (): Shipper =>
    createShipper({
      ...ctx,
      gate: opts.shipGate?.(shipGate) ?? shipGate,
      baseUpdates: opts.shipBaseUpdates?.(createBaseUpdates(ctx)) ?? createBaseUpdates(ctx),
      clock: (shipClock = new ManualClock()),
      dataDir: data.path,
      sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
      identifyProcess: (pid) => systemProcesses.identify(pid),
      isRunning: (id) => running.has(id),
      review: {
        adapter: { complete: opts.review ?? (() => Promise.resolve('{"findings":[]}')) },
        launch: (project, model) => {
          const account = getAccountRow(store.db, project.accountId);
          return {
            model,
            env: {},
            expect: {
              accountId: account.id,
              label: account.label,
              identity: account.expectedIdentity,
              kind: account.kind,
              harness: projectHarness(project, account),
            },
          };
        },
        scratchRoot: data.path,
      },
      ...(opts.load ? { load: opts.load } : {}),
      ...(opts.holdShips ? { holdShips: opts.holdShips } : {}),
    });
  let shipper = makeShipper();
  const unsubscribe =
    opts.trigger === false ? () => undefined : subscribeShipTrigger(bus, store.db, shipper);
  const run = (dir: string, args: string[]): string =>
    execFileSync('git', ['-C', dir, ...args], {
      env: { ...isolatedGitEnv(), GIT_CONFIG_GLOBAL: network.global },
      stdio: 'pipe',
    })
      .toString()
      .trim();
  const commitAt = (dir: string, files: ReadonlyMap<string, string>): string => {
    for (const [path, content] of files) {
      const file = join(dir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    const paths = [...files.keys()];
    run(dir, ['add', '--', ...paths]);
    run(dir, ['commit', '-q', '-m', `Add ${paths.join(', ')}`]);
    return run(dir, ['rev-parse', 'HEAD']);
  };
  const teammatePushFiles = (branch: string, files: ReadonlyMap<string, string>): string => {
    const other = createTempClone(remote.origin.path);
    try {
      // A branch origin already has, a pull request's, goes on from its tip there.
      if (branch !== 'main') {
        const held = run(other.path, ['branch', '-r', '--list', `origin/${branch}`]) !== '';
        run(other.path, ['switch', '-q', ...(held ? [] : ['-c']), branch]);
      }
      const sha = commitAt(other.path, files);
      run(other.path, ['push', '-q', 'origin', branch]);
      return sha;
    } finally {
      other.cleanup();
    }
  };
  let closed = false;
  const closeHarness = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    close();
    data.cleanup();
    worktrees.cleanup();
    remote.cleanup();
    network.cleanup();
  };
  if (!opts.outlivesTest) onTestFinished(closeHarness);
  return {
    store,
    bus,
    state,
    inbox,
    git,
    gitRefusals,
    gh,
    jobs,
    ctx,
    admission,
    logs,
    starter: createBatchStarter(ctx),
    get shipper() {
      return shipper;
    },
    askBeforeSaving() {
      state.write((c) => {
        setRuleAsking(c, seeded.id, DecisionRule.WorktreeLeftovers, true);
      });
    },
    restartShipper() {
      shipper = makeShipper();
      return shipper;
    },
    get shipClock() {
      return shipClock;
    },
    dataDir: data.path,
    worktreeRoot,
    pins,
    keptRoot,
    running,
    project: seeded,
    repo: remote.repo.path,
    origin: remote.origin.path,
    ticks,
    pnpm,
    addTask(title, opts = {}) {
      return state.write((c) =>
        insertTask(c, seeded.id, {
          title,
          description: opts.description ?? '',
          acceptanceCriteria: opts.acceptanceCriteria ?? ['it works'],
          areas: opts.areas ?? ['api'],
          dependsOn: opts.dependsOn ?? [],
          ...(opts.landing === undefined ? {} : { landing: opts.landing }),
          ...(opts.workspaceMode === undefined ? {} : { workspaceMode: opts.workspaceMode }),
          ...(opts.why === undefined ? {} : { why: opts.why }),
          ...(opts.external === undefined ? {} : { external: opts.external }),
        }),
      );
    },
    settle(id, to) {
      state.write((c) => {
        for (const step of pathBetween(getWorkstreamRow(c.tx, id).state, to))
          transitionWorkstream(c, id, { to: step, fence: null });
        if (to === 'DONE') setTaskStatus(c, getWorkstreamRow(c.tx, id).taskId, 'done');
      });
    },
    commit(path, content = `${path}\n`) {
      return commitAt(remote.repo.path, new Map([[path, content]]));
    },
    commitFiles: (files) => commitAt(remote.repo.path, files),
    git$: (...args) => run(remote.repo.path, args),
    gitAt: (dir, ...args) => run(dir, args),
    origin$: (...args) => run(remote.origin.path, args),
    teammatePush(branch, path, content = `${path}\n`) {
      return teammatePushFiles(branch, new Map([[path, content]]));
    },
    teammatePushFiles,
    notices: () => noticesPosted(store.db),
    cards: () => listInbox(store.db, { states: ['OPEN'] }).filter((i) => i.kind === InboxKind.Flag),
    only(items) {
      const [item] = items;
      if (item === undefined || items.length !== 1)
        throw new Error(`expected exactly one, got ${String(items.length)}`);
      return item;
    },
    close: closeHarness,
  };
}

/**
 * Start-up's batch recovery over the harness, as the daemon runs it after a restart. `git` and `inbox`
 * stand in for a restarted daemon's own.
 */
export const recoverOn = (
  h: DeliveryHarness,
  own: { readonly git?: Git; readonly inbox?: InboxService } = {},
) =>
  recoverBatches({
    folderHold: h.ctx.folderHold,
    jobs: h.jobs,
    state: h.state,
    git: h.git,
    inbox: h.inbox,
    processes: systemProcesses,
    shipper: h.shipper,
    starter: h.starter,
    logger: silentLogger,
    ...own,
    worktrees: { ctx: { ...h.ctx, ...own }, root: h.worktreeRoot },
  });
