import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import {
  BatchState,
  Effort,
  FixBatchKind,
  InboxKind,
  mintId,
  ProjectDto,
  PullRequestChecks,
  PullRequestState,
  QuestionCategory,
  RequiredChecksState,
  TaskDto,
  Urgency,
  WorkstreamState,
  type BatchId,
  type TaskId,
} from '@10db/contracts';
import {
  insertBatch,
  insertInboxItem,
  insertWorkstream,
  patchBatch,
  recordPullRequestStatus,
  setBatchNotice,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { GhError, type GhCall } from '../src/github';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { FakeGh } from './fake-gh';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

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

let home: TempDir;
let shipped: TempDir;
let repos: TempDir[];
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;

beforeEach(async () => {
  home = tempDir('overview home');
  shipped = tempDir('overview skill');
  repos = [];
  await buildAgentSkill(shipped.path);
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
  });
  api = apiClient(daemon.url, daemon.token);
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
const Overview = z.object({
  readAt: z.iso.datetime(),
  limits: z.string(),
  project: z.object({ id: z.string(), name: z.string() }),
  machine: z.object({ scope: z.literal('machine'), holding: z.boolean() }).loose(),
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
      requiredChecks: { state: 'failing', readFromBatchId: root },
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
