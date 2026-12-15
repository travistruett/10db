import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import {
  AdmissionDto,
  BatchState,
  currentStep,
  Effort,
  FixBatchKind,
  InboxItemDto,
  InboxKind,
  LIST_SETTLED_WINDOW,
  mintId,
  ProjectDto,
  PullRequestChecks,
  PullRequestState,
  QuestionCategory,
  RequiredChecksState,
  StatusDto,
  StepRole,
  StepStatus,
  TaskDto,
  TaskStatus,
  Urgency,
  Verdict,
  WorkstreamState,
  type BatchId,
  type TaskId,
} from '@10db/contracts';
import {
  acquireClaims,
  FOLDER_CLAIM,
  releaseClaims,
  type ClaimRequest,
  insertBatch,
  insertInboxItem,
  insertWorkstream,
  patchBatch,
  patchWorkstream,
  recordPullRequestStatus,
  setBatchNotice,
  setTaskStatus,
  setWorkstreamNotice,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ManualClock } from '../src/clock';
import type { RunningDaemon } from '../src/daemon';
import { createGh, GhError, type GhCall } from '../src/github';
import type { ScriptInstaller } from '../src/self-update';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { FakeGh } from './fake-gh';
import { createTempRepo, tempDir, waitForAsync, type TempDir } from './fixtures';

/** A GitHub that never answers, so the pull request watch records nothing over the rows seeded here. */
class SilentGh extends FakeGh {
  override watchPullRequests(_input: unknown, call?: GhCall): Promise<never> {
    return new Promise((_resolve, reject) => {
      call?.signal?.addEventListener('abort', () => {
        reject(new GhError('aborted', 'stopped'));
      });
    });
  }
}

/** A GitHub whose shared query gives a recorded answer, read by the real reader. */
class RecordedGh extends FakeGh {
  /** The answer; null answers as gh does when GitHub fails the call. */
  answer: unknown = null;
  /** The calls gh was asked to make. */
  reads = 0;

  override watchPullRequests(input: { readonly repo: string; readonly urls: readonly string[] }) {
    const reader = createGh(() => {
      this.reads += 1;
      return Promise.resolve(
        this.answer === null
          ? { exitCode: 1, stdout: '', stderr: 'HTTP 502: Bad Gateway\n' }
          : { exitCode: 0, stdout: JSON.stringify(this.answer), stderr: '' },
      );
    });
    return reader.watchPullRequests(input, { env: {}, timeoutMs: 1000 });
  }
}

const jobLink = (job: string) => `https://github.com/acme/widgets/actions/runs/1/job/${job}`;

/** One Actions job of the recorded head. None is required, so only the report decides the card. */
function actionsJob(
  name: string,
  run: string,
  job: string,
  conclusion: 'SUCCESS' | 'FAILURE' | 'CANCELLED' | null,
  [startedAt, completedAt]: readonly [string, string | null],
) {
  return {
    __typename: 'CheckRun',
    name,
    status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion,
    startedAt: `2026-03-04T09:${startedAt}Z`,
    completedAt: completedAt === null ? null : `2026-03-04T09:${completedAt}Z`,
    detailsUrl: jobLink(job),
    isRequired: false,
    checkSuite: {
      workflowRun: { id: run, event: 'pull_request', workflow: { id: `W_${name}`, name } },
    },
  };
}

/** The shared query's answer for pull request 1, open with these checks on its head. */
function openWith(...nodes: object[]) {
  const contexts = { pageInfo: { hasNextPage: false }, nodes };
  const pull = {
    url: 'https://github.com/acme/widgets/pull/1',
    state: 'OPEN',
    mergeable: 'MERGEABLE',
    isInMergeQueue: false,
    autoMergeRequest: null,
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts } } }] },
  };
  return { data: { repository: { p1: pull } } };
}

let home: TempDir;
let shipped: TempDir;
let repos: TempDir[];
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;

/** Starts the daemon the CLI talks to; `extra` adds what a case watches or fakes. */
async function start(extra: Partial<Parameters<typeof startDaemonWithProfiles>[0]> = {}) {
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    // Where the CLI looks for daemon.json and its token under that HOME.
    dataDir: join(home.path, 'Library', 'Application Support', '10db'),
    port: 0,
    adapter: new FakeAdapter({}),
    gh: new SilentGh(),
    logLevel: 'error',
    caffeinate: () => null,
    watch: false,
    builderHome: home.path,
    agentSkill: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
    ...extra,
  });
  api = apiClient(daemon.url, daemon.token);
}

beforeEach(async () => {
  home = tempDir('overview home');
  shipped = tempDir('overview skill');
  repos = [];
  await buildAgentSkill(shipped.path);
  await start();
});
afterEach(async () => {
  await daemon.stop();
  for (const dir of [home, shipped, ...repos]) dir.cleanup();
});

/** The bundled CLI in a process of its own; never synchronous, which would stop the daemon here. */
async function cli(...args: string[]) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(shipped.path, 'tendb.mjs'), ...args],
      { cwd: home.path, env: { HOME: home.path, PATH: process.env['PATH'] } },
    );
    return { code: 0, stdout, stderr };
  } catch (e) {
    return z.object({ code: z.number(), stdout: z.string(), stderr: z.string() }).parse(e);
  }
}

async function refused(...args: string[]): Promise<string> {
  const ran = await cli(...args);
  expect(ran.code).toBe(1);
  expect(ran.stdout).toBe('');
  return ran.stderr;
}

async function createProject(name: string): Promise<ProjectDto> {
  const repo = createTempRepo();
  repos.push(repo);
  return api.post('/projects', ProjectDto, {
    name,
    repoPath: realpathSync(repo.path),
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
}

async function createTask(project: ProjectDto, title: string): Promise<TaskId> {
  const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
    title,
    why: 'It matters to the builder.',
    acceptanceCriteria: ['It holds'],
    areas: ['src'],
  });
  return task.id;
}

let seeded = 0;

/** An open batch in a copy of its own, so a project can hold several. */
function openBatch(project: ProjectDto, title: string, fixes?: BatchId, head = 'aaa111'): BatchId {
  seeded += 1;
  const copy = join(home.path, `copy-${String(seeded)}`);
  return daemon.state.write((ctx) => {
    const { id } = insertBatch(ctx, {
      projectId: project.id,
      title,
      baseBranch: 'main',
      worktreePath: copy,
      ...(fixes === undefined ? {} : { ciFix: { of: fixes, head, kind: FixBatchKind.Ci } }),
    });
    patchBatch(ctx, id, { branch: `10db/${id}`, repo: 'acme/widgets' });
    transitionBatch(ctx, id, { to: BatchState.Open });
    return id;
  });
}

function shipping(id: BatchId): BatchId {
  daemon.state.write((ctx) => transitionBatch(ctx, id, { to: BatchState.Shipping }));
  return id;
}

/** Ships a batch as pull request `n`, recording what was last read of it when `state` is given. */
function shippedAs(id: BatchId, n: number, state?: PullRequestState): BatchId {
  shipping(id);
  daemon.state.write((ctx) => {
    patchBatch(ctx, id, { prUrl: `https://github.com/acme/widgets/pull/${String(n)}` });
    transitionBatch(ctx, id, { to: BatchState.Shipped });
    if (state === undefined) return;
    recordPullRequestStatus(ctx, id, {
      state,
      checks:
        state === PullRequestState.Merged ? PullRequestChecks.Passing : PullRequestChecks.Failing,
      failingChecks: state === PullRequestState.Merged ? [] : [{ name: 'CI / gate', url: null }],
      checkedAt: '2026-12-12T01:00:00.000Z',
      unknownReason: null,
    });
  });
  return id;
}

function queue(taskId: TaskId, batchId: BatchId) {
  return daemon.state.write((ctx) =>
    insertWorkstream(ctx, taskId, { batchId, first: { model: 'sonnet', effort: Effort.Medium } }),
  ).id;
}

/** A finished run in the batch, which keeps the batch in the daemon's default list. */
function ran(taskId: TaskId, batchId: BatchId): void {
  const id = queue(taskId, batchId);
  daemon.state.write((ctx) =>
    transitionWorkstream(ctx, id, { to: WorkstreamState.Cancelled, fence: null }),
  );
}

function raise(project: ProjectDto, title: string) {
  return daemon.state.write((ctx) =>
    insertInboxItem(ctx, {
      projectId: project.id,
      kind: InboxKind.Flag,
      title,
      body: '',
      options: [],
      recommendation: null,
      category: QuestionCategory.Other,
      urgency: Urgency.Normal,
      detail: null,
      foldKey: null,
      targets: [],
    }),
  ).id;
}

const Batch = z.object({ id: z.string() }).loose();
const Machine = z.object({
  scope: z.literal('machine'),
  holding: z.boolean().nullable(),
  holds: z.array(z.object({ name: z.string(), line: z.string(), busiest: z.array(z.string()) })),
  notices: z.array(z.object({ name: z.string(), line: z.string() })),
  lanes: z.object({ running: z.number().nullable(), cap: z.number().nullable() }),
  disk: z.object({ freeBytes: z.number().nullable(), floorBytes: z.number().nullable() }),
  load: z.object({ timesLimit: z.number(), holding: z.boolean() }).nullable(),
});
const Overview = z.object({
  readAt: z.iso.datetime(),
  limits: z.string(),
  project: z.object({ id: z.string(), name: z.string() }),
  machine: Machine,
  runs: z.array(z.object({ taskId: z.string() }).loose()),
  batches: z.array(Batch),
  inbox: z.array(z.object({ id: z.string() }).loose()),
});
const Lookup = z.object({ project: z.object({ id: z.string() }).loose(), batch: Batch });

async function overview(ref: string) {
  const out = await cli('overview', ref);
  expect(out.stderr).toBe('');
  // No path of this machine leaves in a snapshot.
  expect(out.stdout).not.toContain(home.path);
  return Overview.parse(JSON.parse(out.stdout));
}

async function lookup(ref: string, id: string) {
  const out = await cli('batch', ref, id);
  expect(out.stderr).toBe('');
  expect(out.stdout).not.toContain(home.path);
  return Lookup.parse(JSON.parse(out.stdout)).batch;
}

/** `status --json`, plain `status` and the overview's machine, which must tell the same story. */
async function machineReads(project: string) {
  const json = await cli('status', '--json');
  expect(json.stderr).toBe('');
  const plain = await cli('status');
  expect(plain.stderr).toBe('');
  const machine = Machine.parse(JSON.parse(json.stdout));
  const inOverview = (await overview(project)).machine;
  expect(inOverview).toEqual(machine);
  return { machine, plain: plain.stdout.trimEnd().split('\n') };
}

const NEXT_COMMIT = 'b'.repeat(40);

/**
 * Restarts as a packaged app that watches its disk and load, with a newer build of main to stage. Time
 * moves only when the case advances the clock, and nothing asks GitHub or installs.
 */
async function startUpdatable() {
  await daemon.stop();
  const clock = new ManualClock(new Date());
  const disk = { free: 500e9 };
  const installer: ScriptInstaller = {
    stage: () => Promise.resolve({ ok: true, current: false, dir: home.path, commit: NEXT_COMMIT }),
    // The install script quits the app, so it never ends while this daemon runs.
    apply: () => Promise.resolve({ ok: true, ended: new Promise<void>(() => undefined) }),
    stop: () => Promise.resolve(),
    outcome: { read: () => null, clear: () => undefined },
    rollback: { read: () => null, clear: () => undefined },
  };
  await start({
    clock,
    disk: { freeBytes: () => disk.free },
    load: { read: () => ({ load: 1, cores: 8 }), sampleMs: 1000 },
    build: {
      commit: 'a'.repeat(40),
      repository: 'acme/10db',
      releaseDir: home.path,
      updatable: true,
    },
    selfUpdate: {
      intervalMs: 1000,
      headOf: () => Promise.resolve(NEXT_COMMIT),
      isAhead: () => Promise.resolve(true),
      commitSubjects: () => Promise.resolve([]),
      installer,
    },
  });
  await api.put('/settings/self-update', z.unknown(), { enabled: true });
  return { clock, disk };
}

/** Moves the daemon's clock a second at a time until `check` holds. */
function advanceUntil(clock: ManualClock, check: () => Promise<boolean>) {
  // A step at a time: the update's next check is armed only once the last one has finished.
  return waitForAsync(async () => {
    clock.advance(1000);
    return await check();
  }, 40_000);
}

const statusLines = async () => (await api.get('/status', StatusDto)).lines;

describe('10db-task status, bundled, around an update of the app', () => {
  it('shows an update that waits for a quiet moment as a notice until the drain begins', async () => {
    const { clock, disk } = await startUpdatable();
    const project = await createProject('alpha');
    // A batch on its way out is mid-session, so the update waits instead of installing.
    shipping(openBatch(project, 'On its way'));
    await advanceUntil(clock, async () =>
      (await statusLines()).some((line) => line.kind === 'update_hold'),
    );

    const waiting = await machineReads('alpha');
    const [waitLine] = (await statusLines()).filter((line) => line.kind === 'update_hold');
    expect(waitLine?.line).toContain('quiet moment');
    expect(waiting.machine).toEqual({
      scope: 'machine',
      holding: false,
      holds: [],
      notices: [{ name: 'update', line: waitLine?.line }],
      lanes: { running: 0, cap: 4 },
      disk: { freeBytes: 500e9, floorBytes: 20e9 },
      // A load of 1 on 8 cores, against a limit of a quarter above the cores.
      load: { timesLimit: 0.1, holding: false },
    });
    expect(waiting.plain).toEqual([
      'Holding new work: no',
      'Nothing is holding new work.',
      expect.stringMatching(/^notice\tupdate\tAn update waits for a quiet moment/),
      'lanes\t0/4',
      'disk\t465.7 GB free, floor 18.6 GB',
      expect.stringMatching(/^load\t[\d.]+x the limit$/),
    ]);

    await api.post('/settings/self-update/install-now', z.unknown());
    disk.free = 1e9;
    const draining = await machineReads('alpha');
    expect(draining.machine.holding).toBe(true);
    expect(draining.machine.holds.map((hold) => hold.name).sort()).toEqual(['disk', 'drain']);
    expect(draining.machine.notices).toEqual([]);
    expect(draining.plain[0]).toBe('Holding new work: yes');
    expect(draining.plain).toContainEqual(expect.stringMatching(/^hold\tdrain\tHolding new work/));
    expect(draining.plain).toContainEqual(expect.stringMatching(/^hold\tdisk\t/));
  });

  it('reports an install at an idle moment as a hold, though no status line says it', async () => {
    const { clock } = await startUpdatable();
    await createProject('alpha');
    await advanceUntil(
      clock,
      async () => (await api.get('/admission', AdmissionDto)).updateHold === true,
    );
    expect((await statusLines()).filter((line) => line.kind === 'update_hold')).toEqual([]);

    const installing = await machineReads('alpha');
    expect(installing.machine.holding).toBe(true);
    expect(installing.machine.holds).toEqual([
      { name: 'drain', line: 'An update holds new work until it installs.', busiest: [] },
    ]);
    expect(installing.plain.slice(0, 2)).toEqual([
      'Holding new work: yes',
      'hold\tdrain\tAn update holds new work until it installs.',
    ]);
  });
});

describe('10db-task and the Inbox, over a check that a later run passed', () => {
  it('name only the failure that still stands, and drop it once it passes', async () => {
    await daemon.stop();
    const gh = new RecordedGh();
    const oldJob = actionsJob('test-budget', 'WR_1', '151014570681', 'FAILURE', ['33:10', '34:01']);
    const newJob = actionsJob('test-budget', 'WR_2', '151014830205', 'SUCCESS', ['34:20', '34:58']);
    gh.answer = openWith(
      oldJob,
      newJob,
      actionsJob('backend-static', 'WR_3', '3', 'FAILURE', ['33:10', '34:30']),
    );
    await start({ gh, prWatchIntervalMs: 100 });
    const project = await createProject('alpha');
    const id = shippedAs(openBatch(project, 'Two runs'), 1);
    const cards = async () =>
      (await api.get('/inbox?state=OPEN', z.array(InboxItemDto))).filter((card) =>
        card.title.startsWith('Pull request checks failed'),
      );

    await waitForAsync(async () => (await cards()).length === 1);
    expect((await lookup('alpha', id))['pr']).toMatchObject({
      checks: 'failing',
      failing: ['backend-static'],
    });
    expect((await overview('alpha')).inbox).toContainEqual(
      expect.objectContaining({
        title: 'Pull request checks failed for "Two runs": backend-static',
      }),
    );
    const [card] = await cards();
    expect(card?.body).toContain(jobLink('3'));
    expect(card?.body).not.toContain(jobLink('151014570681'));
    const failing = async () =>
      z
        .object({ failing: z.array(z.string()) })
        .parse((await lookup('alpha', id))['pr'])
        .failing.toSorted();

    // A read GitHub fails says nothing new: the failure and its card stand.
    gh.answer = null;
    const from = gh.reads;
    await waitForAsync(() => Promise.resolve(gh.reads >= from + 3));
    expect(await cards()).toHaveLength(1);
    expect(await failing()).toEqual(['backend-static']);

    // A newer run of the check that GitHub cancelled proves nothing: the old failure is named again.
    const cancelled = actionsJob('test-budget', 'WR_6', '6', 'CANCELLED', ['35:10', '35:20']);
    gh.answer = openWith(
      oldJob,
      newJob,
      cancelled,
      actionsJob('backend-static', 'WR_3', '3', 'FAILURE', ['33:10', '34:30']),
    );
    await waitForAsync(async () => (await failing()).length === 2);
    expect(await failing()).toEqual(['backend-static', 'test-budget']);
    const [again] = await cards();
    expect(again?.body).toContain(jobLink('151014570681'));

    gh.answer = openWith(
      oldJob,
      newJob,
      actionsJob('backend-static', 'WR_4', '4', 'SUCCESS', ['35:00', '35:30']),
      actionsJob('e2e', 'WR_5', '5', null, ['35:00', null]),
    );
    await waitForAsync(async () => (await cards()).length === 0);
    expect((await lookup('alpha', id))['pr']).toMatchObject({ checks: 'pending', failing: [] });
  });
});

describe('10db-task overview and batch, bundled, against the real daemon', () => {
  it('snapshots one project and looks one batch up, never passing off a notice as a result', async () => {
    const alpha = await createProject('alpha');
    const beta = await createProject('beta');
    const empty = await createProject('empty');

    const retried = await createTask(alpha, `Alpha retried ${home.path}/notes`);
    const fixing = await createTask(alpha, 'Alpha CI repair');
    const waitingOnRead = await createTask(alpha, 'Alpha unread');
    const landed = await createTask(alpha, 'Alpha landed');

    const merged = shippedAs(openBatch(alpha, 'Long ago'), 1, PullRequestState.Merged);
    const landedRecently = shippedAs(openBatch(alpha, 'Just landed'), 2, PullRequestState.Merged);
    ran(landed, landedRecently);
    const superseded = shippedAs(openBatch(alpha, 'Closed, redone'), 3, PullRequestState.Closed);
    ran(retried, superseded);

    const root = shippedAs(openBatch(alpha, 'Root\twith\ntabs'), 4, PullRequestState.Open);
    daemon.state.write((ctx) => {
      patchBatch(ctx, root, {
        prRequired: {
          state: RequiredChecksState.Failing,
          failing: [{ name: 'CI / gate', link: null, jobId: null, runId: null, description: null }],
          pending: [],
          cancelled: [],
          head: 'aaa111',
        },
      });
      setBatchNotice(ctx, root, {
        key: 'ci',
        tone: 'info',
        line: `CI passed\tper\nan old notice at ${home.path}/gate.log`,
        body: 'Not part of the snapshot.',
        record: 'SENTINEL-RECORD',
      });
    });
    const fix = shipping(openBatch(alpha, 'Root CI fix', root));
    const fixRun = queue(fixing, fix);
    const unread = shippedAs(openBatch(alpha, 'Never read'), 5);
    ran(waitingOnRead, unread);
    // Merged and repaired twice: only the newer repair is recent enough for the default list.
    const repaired = shippedAs(openBatch(alpha, 'Repaired long ago'), 6, PullRequestState.Merged);
    const firstFix = shippedAs(openBatch(alpha, 'First fix', repaired), 6);
    const secondFix = shippedAs(openBatch(alpha, 'Second fix', repaired, 'bbb222'), 6);
    ran(landed, secondFix);
    const redo = shipping(openBatch(alpha, `Redo ${home.path}/notes`));
    const redoRun = queue(retried, redo);
    const card = raise(alpha, 'Alpha\tneeds\nyou');

    const betaTask = await createTask(beta, 'Beta only');
    const betaBatch = shipping(openBatch(beta, 'Beta work'));
    queue(betaTask, betaBatch);
    const betaCard = raise(beta, 'Beta needs you');

    const snapshot = await overview('alpha');
    expect(snapshot.project).toEqual({ id: alpha.id, name: 'alpha' });
    expect(snapshot.batches.map((b) => b.id).sort()).toEqual([root, fix, unread, redo].sort());
    expect(snapshot.runs.map((r) => r.taskId).sort()).toEqual([fixing, retried].sort());
    expect(snapshot.runs).toContainEqual(
      expect.objectContaining({
        taskId: fixing,
        taskTitle: 'Alpha CI repair',
        workstreamId: fixRun,
        batchId: fix,
        state: 'QUEUED',
        step: { number: 1 },
      }),
    );
    expect(snapshot.runs).toContainEqual(expect.objectContaining({ workstreamId: redoRun }));
    // Beside any card the daemon raises for the project itself.
    expect(snapshot.inbox).toContainEqual({
      id: card,
      kind: 'flag',
      urgency: 'normal',
      title: 'Alpha\tneeds\nyou',
      workstreamIds: [],
    });
    expect(JSON.stringify(snapshot)).not.toContain(betaBatch);
    expect(JSON.stringify(snapshot)).not.toContain(betaCard);
    const ofBeta = await overview(beta.id);
    expect(ofBeta.batches.map((b) => b.id)).toEqual([betaBatch]);
    expect(ofBeta.inbox.map((c) => c.id)).toContain(betaCard);
    expect(ofBeta.inbox.map((c) => c.id)).not.toContain(card);
    expect(await overview(empty.id)).toMatchObject({ runs: [], batches: [] });

    const failed = await lookup('alpha', root);
    expect(failed).toMatchObject({
      title: 'Root\twith\ntabs',
      state: 'SHIPPED',
      branch: `10db/${root}`,
      baseBranch: 'main',
      prUrl: 'https://github.com/acme/widgets/pull/4',
      pr: {
        state: 'open',
        checks: 'failing',
        failing: ['CI / gate'],
        checkedAt: '2026-12-12T01:00:00.000Z',
      },
      requiredChecks: {
        state: 'failing',
        head: 'aaa111',
        failing: ['CI / gate'],
        pending: [],
        cancelled: [],
        readFromBatchId: root,
      },
      mergeBlocked: null,
      landing: { inLine: false },
      ciFix: null,
      fixes: [{ id: fix, state: 'SHIPPING', head: 'aaa111' }],
      notices: ['CI passed\tper\nan old notice at <local path>'],
    });
    expect(JSON.stringify(failed)).not.toContain('SENTINEL');
    expect(await lookup(alpha.id, fix)).toMatchObject({
      ciFix: { of: root, head: 'aaa111' },
      requiredChecks: { state: 'failing', prChecks: 'failing', readFromBatchId: root },
      fixes: [],
    });
    expect(await lookup('alpha', unread)).toMatchObject({
      state: 'SHIPPED',
      pr: null,
      requiredChecks: null,
    });
    // Too old for the default list, so only all of history has it.
    expect(await lookup('alpha', merged)).toMatchObject({ pr: { state: 'merged' } });
    const old = await lookup('alpha', repaired);
    expect(old['fixes']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstFix }),
        expect.objectContaining({ id: secondFix }),
      ]),
    );

    // A failed read keeps the earlier checks, so its own time must not be given to them.
    daemon.state.write((ctx) =>
      recordPullRequestStatus(ctx, root, {
        state: PullRequestState.Unknown,
        checks: PullRequestChecks.Passing,
        failingChecks: [],
        checkedAt: '2026-12-12T02:00:00.000Z',
        unknownReason:
          'no /private/var/gh.log https://github.com/acme/widgets or /Volumes/work/gh here',
      }),
    );
    expect((await lookup('alpha', root))['pr']).toEqual({
      state: 'unknown',
      checks: 'passing',
      failing: [],
      checkedAt: null,
      readFailedAt: '2026-12-12T02:00:00.000Z',
      unknownReason: 'no <local path> https://github.com/acme/widgets or <local path> here',
    });

    // This daemon watches neither its disk nor its load, so it can't be said to be idle.
    const unwatched = await machineReads(alpha.id);
    expect(unwatched.machine).toMatchObject({
      holding: null,
      disk: { freeBytes: null },
      load: null,
    });
    expect(unwatched.plain[0]).toBe('Holding new work: unknown');
    expect(unwatched.plain).not.toContain('Nothing is holding new work.');
    expect(unwatched.plain).toContain('load\tunknown');
    expect(await refused('status', '--verbose')).toContain('usage: status [--json]');
    expect(await refused('status', '--json', 'extra')).toContain('usage: status [--json]');

    expect(await refused('batch', 'alpha', 'nope')).toContain('usage: batch');
    expect(await refused('batch', 'alpha', betaBatch)).toContain(`No batch ${betaBatch} in alpha`);
    expect(await refused('batch', 'alpha', mintId('Batch'))).toContain('No batch bat_');
    expect(await refused('batch', 'gamma', root)).toContain('No project gamma');
    expect(await refused('overview')).toContain('usage: overview');
    const twin = await createProject('alpha');
    const ambiguous = await refused('overview', 'alpha');
    expect(ambiguous).toContain(alpha.id);
    expect(ambiguous).toContain(twin.id);

    await daemon.stop();
    expect(await refused('overview', alpha.id)).toContain('10db');
  });
});

const BatchRuns = Lookup.extend({
  format: z.literal(1),
  readAt: z.iso.datetime(),
  limits: z.string(),
  runs: z.array(z.object({ workstreamId: z.string(), state: z.string() }).loose()),
});

async function batchRuns(ref: string, id: string) {
  const out = await cli('batch', ref, id, '--runs');
  expect(out.stderr).toBe('');
  expect(out.stdout).not.toContain(home.path);
  return BatchRuns.parse(JSON.parse(out.stdout));
}

/** A run walked to Done, as a lane leaves one. */
function done(taskId: TaskId, batchId: BatchId) {
  const id = queue(taskId, batchId);
  for (const to of [
    WorkstreamState.Starting,
    WorkstreamState.Running,
    WorkstreamState.Verifying,
    WorkstreamState.Done,
  ])
    daemon.state.write((ctx) => transitionWorkstream(ctx, id, { to, fence: null }));
  return id;
}

const finish = (taskId: TaskId) => {
  daemon.state.write((ctx) => {
    setTaskStatus(ctx, taskId, TaskStatus.Done);
  });
};

describe('10db-task batch --runs, bundled, against the real daemon', () => {
  // Value: protects=every run of one batch of one project is listed, however old, and nothing else;
  // fails_when=the run list's window drops an old member, another batch's, fix's or project's run is listed,
  // or a bad request prints a list; why_new=project scoping of the skill's token (permissions, core);
  // no_claim=the reads are one snapshot of an open batch.
  it('lists one batch’s runs, old and recent, and no other batch’s', async () => {
    const alpha = await createProject('alpha');
    const beta = await createProject('beta');

    const followed = openBatch(alpha, 'Followed');
    const old = await createTask(alpha, `Finished long ago ${home.path}/notes`);
    const oldRun = done(old, followed);
    finish(old);
    // Enough newer finished tasks to push that one out of the run list's recent history.
    for (let i = 0; i < LIST_SETTLED_WINDOW; i += 1)
      finish(await createTask(alpha, `Later ${String(i)}`));
    const retried = await createTask(alpha, 'Started twice');
    const firstTry = queue(retried, followed);
    daemon.state.write((ctx) =>
      transitionWorkstream(ctx, firstTry, { to: WorkstreamState.Cancelled, fence: null }),
    );
    const secondTry = queue(retried, followed);

    const other = openBatch(alpha, 'Another batch');
    const otherRun = queue(await createTask(alpha, 'Elsewhere'), other);
    // Merged, so its done tasks count as settled history and can leave the window.
    const fix = openBatch(alpha, 'CI fix', shippedAs(followed, 1, PullRequestState.Merged));
    const fixRun = queue(await createTask(alpha, 'Repair'), fix);
    const empty = openBatch(alpha, 'Nothing in it');
    const betaBatch = openBatch(beta, 'Beta work');
    const betaRun = queue(await createTask(beta, 'Beta only'), betaBatch);

    const Ids = z.array(z.object({ id: z.string() }));
    const listed = async (query: string) =>
      (await api.get(`/workstreams${query}`, Ids)).map((run) => run.id);
    expect(await listed('?active=false')).not.toContain(oldRun);
    expect(await listed(`?active=false&batchId=${followed}`)).toEqual([
      oldRun,
      firstTry,
      secondTry,
    ]);
    expect(await listed(`?batchId=${followed}`)).toEqual([secondTry]);
    expect(await listed(`?active=false&batchId=${mintId('Batch')}`)).toEqual([]);
    await expect(api.get('/workstreams?batchId=nope', Ids)).rejects.toThrow('400');

    const read = await batchRuns('alpha', followed);
    expect(read.project.id).toBe(alpha.id);
    expect(read.limits).toContain('not one snapshot');
    expect(read.runs).toEqual([
      expect.objectContaining({
        taskId: old,
        taskTitle: 'Finished long ago <local path>',
        workstreamId: oldRun,
        batchId: followed,
        state: 'DONE',
        attempt: 0,
        step: { number: 1 },
        createdAt: expect.any(String) as unknown,
        updatedAt: expect.any(String) as unknown,
      }),
      expect.objectContaining({ taskId: retried, workstreamId: firstTry, state: 'CANCELLED' }),
      expect.objectContaining({ taskId: retried, workstreamId: secondTry, state: 'QUEUED' }),
    ]);
    const out = JSON.stringify(read);
    for (const id of [otherRun, fixRun, betaRun, betaBatch]) expect(out).not.toContain(id);
    // The fix keeps its own runs, and the batch without the flag reads as it did.
    expect((await batchRuns(alpha.id, fix)).runs.map((run) => run.workstreamId)).toEqual([fixRun]);
    expect((await batchRuns('alpha', empty)).runs).toEqual([]);
    const plain = JSON.parse((await cli('batch', 'alpha', followed)).stdout) as unknown;
    expect(Object.keys(z.record(z.string(), z.unknown()).parse(plain))).toEqual([
      'readAt',
      'limits',
      'project',
      'batch',
    ]);
    expect(Lookup.parse(plain).batch).toEqual(read.batch);
    // From a listed run on to its review, without a screen.
    const review = await cli('workstream', oldRun, '--review');
    expect(review.stderr).toBe('');
    expect(JSON.parse(review.stdout)).toMatchObject({ workstream: { id: oldRun } });

    expect(await refused('batch', 'beta', followed, '--runs')).toBe(
      `No batch ${followed} in beta (${beta.id}). It may belong to another project.\n`,
    );
    expect(await refused('batch', 'alpha', mintId('Batch'), '--runs')).toContain('No batch bat_');
    for (const args of [
      ['alpha', followed, '--all'],
      ['alpha', followed, '--runs', '--runs'],
      ['alpha', '--runs', followed],
      ['alpha', 'nope', '--runs'],
    ])
      expect(await refused('batch', ...args)).toContain('usage: batch');
    expect((await cli('help', 'batch')).stdout).toContain(
      'usage: node tendb.mjs batch <projectId|name> <batchId> [--runs]\neffect: read\n',
    );
    expect((await cli('help', 'workstreams')).stdout).not.toContain('include finished runs\n');
    await createProject('alpha');
    expect(await refused('batch', 'alpha', followed, '--runs')).toContain('Use an id');
  });
});

const Wait = z.strictObject({
  format: z.literal(1),
  workstreamId: z.string(),
  projectId: z.string(),
  taskId: z.string(),
  batchId: z.string().nullable(),
  state: z.string(),
  wait: z
    .strictObject({
      kind: z.string(),
      line: z.string(),
      endless: z.boolean(),
      since: z.iso.datetime(),
      on: z.strictObject({ taskId: z.string(), workstreamId: z.string().nullable() }).nullable(),
      claim: z.strictObject({ kind: z.string(), name: z.string().optional() }).optional(),
    })
    .nullable(),
  pausedUntil: z.string().nullable(),
  notice: z.strictObject({ tone: z.string(), line: z.string().nullable() }).nullable(),
});

async function waitOf(id: string) {
  const out = await cli('workstream', id, '--wait');
  expect(out.stderr).toBe('');
  // No path of this machine, notice record or model leaves in the read; the shape has no title.
  for (const secret of [home.path, 'SENTINEL', 'sonnet']) expect(out.stdout).not.toContain(secret);
  return Wait.parse(JSON.parse(out.stdout));
}

describe('10db-task workstream --wait, bundled, against the real daemon', () => {
  // Value: protects=an agent follows the queue's recorded wait to its exact task and run;
  // fails_when=the daemon's run read and the skill disagree on a wait, its target, the notice or a run with
  // none, or the read leaks a title, path or notice record; why_new=skill's token reading through the real
  // daemon (permissions, core); no_claim=a later read says the same.
  it('prints what the scheduler recorded, and nothing it did not', async () => {
    await daemon.stop();
    await start({ tickMs: 50 });
    const alpha = await createProject('alpha');
    const task = (title: string, dependsOn: TaskId[] = [], project = alpha) =>
      api
        .post(`/projects/${project.id}/tasks`, TaskDto, {
          title: `Secret title ${title}`,
          why: 'It matters to the builder.',
          acceptanceCriteria: ['It holds'],
          areas: ['src'],
          dependsOn,
        })
        .then((made) => made.id);
    const move = (id: ReturnType<typeof queue>, ...states: WorkstreamState[]) => {
      for (const to of states)
        daemon.state.write((ctx) => transitionWorkstream(ctx, id, { to, fence: null }));
    };
    const insert = (taskId: TaskId, batchId: BatchId | null) =>
      daemon.state.write((ctx) =>
        insertWorkstream(ctx, taskId, {
          batchId,
          first: { model: 'sonnet', effort: Effort.Medium },
        }),
      ).id;

    // One lane, taken by a run under way that records a notice and no wait.
    const beta = await api.patch(`/projects/${(await createProject('beta')).id}`, ProjectDto, {
      maxLanes: 1,
    });
    const busyTask = await task('busy', [], beta);
    const busy = insert(busyTask, null);
    move(busy, WorkstreamState.Starting, WorkstreamState.Running);
    daemon.state.write((ctx) =>
      setWorkstreamNotice(ctx, busy, {
        key: 'wait',
        tone: 'info',
        line: `Reading ${home.path}/gate.log`,
        body: 'SENTINEL-BODY',
        record: 'SENTINEL-RECORD',
      }),
    );
    const noLane = insert(await task('no lane', [], beta), null);

    const unstarted = await task(`unstarted in ${home.path}/notes`);
    const behindUnstarted = insert(await task('behind unstarted', [unstarted]), null);
    const broken = await task('broken');
    const brokenRun = insert(broken, null);
    move(brokenRun, WorkstreamState.Starting, WorkstreamState.Failed);
    const behindBroken = insert(await task('behind broken', [broken]), null);
    const abandoned = openBatch(alpha, 'Secret title of a batch');
    const stranded = insert(await task('stranded'), abandoned);
    daemon.state.write((ctx) => transitionBatch(ctx, abandoned, { to: BatchState.Abandoned }));
    const finishedTask = await task('finished');
    const finished = done(finishedTask, openBatch(alpha, 'Finished'));

    await waitForAsync(async () => {
      for (const id of [noLane, behindUnstarted, behindBroken, stranded])
        if ((await waitOf(id)).wait === null) return false;
      return true;
    });

    expect(await waitOf(behindUnstarted)).toMatchObject({
      workstreamId: behindUnstarted,
      projectId: alpha.id,
      batchId: null,
      state: 'QUEUED',
      wait: {
        kind: 'dependency',
        // The queue's own words, with the path its title carries taken out.
        line: 'for Secret title unstarted in <local path> to finish',
        endless: false,
        on: { taskId: unstarted, workstreamId: null },
      },
      notice: null,
    });
    expect((await waitOf(behindBroken)).wait).toMatchObject({
      kind: 'dependency',
      on: { taskId: broken, workstreamId: brokenRun },
    });
    expect(await waitOf(stranded)).toMatchObject({
      batchId: abandoned,
      wait: { kind: 'copy', endless: true, on: null },
    });
    expect((await waitOf(noLane)).wait).toMatchObject({
      kind: 'lane',
      line: 'for a free lane in this project: 1 of 1 lane in use',
      endless: false,
      on: null,
    });
    expect(await waitOf(busy)).toMatchObject({
      taskId: busyTask,
      state: 'RUNNING',
      wait: null,
      notice: { tone: 'info', line: 'Reading <local path>' },
    });
    expect(await waitOf(finished)).toMatchObject({
      taskId: finishedTask,
      state: 'DONE',
      wait: null,
      pausedUntil: null,
      notice: null,
    });
    expect(await refused('workstream', mintId('Workstream'), '--wait')).toBe(
      'No run has that ID.\n',
    );

    // A claim another run holds is named as data: an area by its name, the folder by its kind only.
    const gamma = await createProject('gamma');
    const holder = insert(await task('holder', [], gamma), null);
    move(holder, WorkstreamState.Starting, WorkstreamState.Running);
    const hold = (request: ClaimRequest) => {
      daemon.state.write((ctx) => {
        releaseClaims(ctx, holder);
        acquireClaims(ctx, {
          projectId: gamma.id,
          workstreamId: holder,
          requests: [request],
          leaseExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
      });
    };
    hold({ kind: 'area', name: 'src' });
    const claimant = insert(await task('claimant', [], gamma), null);
    const claimOf = async () => (await waitOf(claimant)).wait?.claim;
    await waitForAsync(async () => (await claimOf()) !== undefined);
    expect((await waitOf(claimant)).wait).toMatchObject({
      kind: 'claim',
      claim: { kind: 'area', name: 'src' },
      on: { workstreamId: holder },
    });
    hold(FOLDER_CLAIM);
    await waitForAsync(async () => (await claimOf())?.kind === 'folder');
    expect(await claimOf()).toStrictEqual({ kind: 'folder' });

    // A failed run whose build left an account of its work, read as a driver would after `workstream <id>`.
    const built = currentStep({ steps: [], stepIndex: 0, model: 'sonnet', effort: Effort.Medium });
    const report = {
      summary: `Changed nothing.\nThe check is already in ${home.path}/notes.\nSee ~/My Notes/a.md`,
      sessionId: mintId('Session'),
      at: '2026-12-13T03:00:00.000Z',
      attempt: 1,
    };
    const plan = { summary: 'SENTINEL-PLAN', verdict: null, sessionId: report.sessionId };
    daemon.state.write((ctx) => {
      patchWorkstream(ctx, brokenRun, null, {
        steps: [{ ...built, plansFirst: true, result: { ...plan, at: report.at }, report }],
      });
    });
    const implementation = async (id: string) => {
      const out = await cli('workstream', id, '--implementation');
      expect(out.stderr).toBe('');
      for (const secret of [home.path, 'SENTINEL']) expect(out.stdout).not.toContain(secret);
      return JSON.parse(out.stdout) as unknown;
    };
    expect(await implementation(brokenRun)).toStrictEqual({
      format: 1,
      workstreamId: brokenRun,
      projectId: alpha.id,
      taskId: broken,
      batchId: null,
      state: 'FAILED',
      hasPlan: true,
      report: {
        summary: 'Changed nothing.\nThe check is already in <local path>\nSee <local path>',
        at: '2026-12-13T03:00:00.000Z',
        attempt: 1,
        current: true,
      },
    });
    expect(await implementation(finished)).toMatchObject({
      taskId: finishedTask,
      hasPlan: false,
      report: null,
    });

    // An approval of a diagnostic only, which the daemon records as any approval: only its summary says so.
    const approval = {
      summary: `Approved as a diagnostic only: nothing is fixed. See ${home.path}/notes and ~/notes`,
      verdict: Verdict.Approve,
      sessionId: report.sessionId,
      at: '2026-12-13T04:00:00.000Z',
    };
    daemon.state.write((ctx) => {
      patchWorkstream(ctx, behindBroken, null, {
        steps: [
          {
            ...built,
            role: StepRole.Review,
            status: StepStatus.Done,
            result: { ...approval, head: 'abc123' },
            report: { ...report, summary: 'SENTINEL-REPORT' },
          },
        ],
      });
    });
    const note = async (id: string) => {
      const out = await cli('workstream', id, '--review-note');
      expect(out.stderr).toBe('');
      for (const secret of [home.path, 'SENTINEL']) expect(out.stdout).not.toContain(secret);
      return JSON.parse(out.stdout) as unknown;
    };
    expect(await note(behindBroken)).toStrictEqual({
      format: 1,
      workstreamId: behindBroken,
      projectId: alpha.id,
      taskId: expect.any(String) as unknown,
      batchId: null,
      state: 'QUEUED',
      review: {
        step: { number: 1, role: 'review', status: 'done' },
        standing: 'current',
        verdict: 'approve',
        recordedAt: '2026-12-13T04:00:00.000Z',
        head: 'abc123',
        summary:
          'Approved as a diagnostic only: nothing is fixed. See <local path> and <local path>',
      },
    });
    // A run with a plan and a report and no verdict has no review to note.
    expect(await note(brokenRun)).toMatchObject({ taskId: broken, review: null });

    // The other views of the same run still read.
    for (const flags of [[], ['--review']]) {
      const out = await cli('workstream', behindUnstarted, ...flags);
      expect(out.stderr).toBe('');
      expect(out.stdout).toContain(behindUnstarted);
    }
    expect((await cli('help', 'workstream')).stdout).toContain('--wait');
  });
});
