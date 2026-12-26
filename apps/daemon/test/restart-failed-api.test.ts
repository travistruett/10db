import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGENT_SKILL_TOKEN_FILE,
  ANSWERER_HEADER,
  Answerer,
  BatchDto,
  ProjectDto,
  TaskDto,
  WorkstreamDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  acquireClaims,
  activeClaims,
  claimRequestsForTask,
  getProject,
  insertBatch,
  insertWorkstream,
  patchWorkstream,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { createTempRepo, tempDir, waitForAsync } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let worktrees: { path: string; cleanup(): void };
let daemon: RunningDaemon;
beforeEach(async () => {
  data = tempDir('restart failed');
  worktrees = tempDir('restart failed worktrees');
  repo = createTempRepo();
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    worktreeRoot: worktrees.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    // A tick long enough that a queued run stays where the test left it.
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  // A start requests a tick; let it finish before the daemon closes its logger.
  await daemon.scheduler.idle();
  await daemon.stop();
  repo.cleanup();
  worktrees.cleanup();
  data.cleanup();
});

const api = () => apiClient(daemon.url, daemon.token);

const startTask = (taskId: TaskId, body: unknown) =>
  api().send('POST', `/tasks/${taskId}/start`, body);

const batchesOf = (projectId: ProjectId) =>
  api().get(`/projects/${projectId}/batches`, z.array(BatchDto));

/** A pull-request project with one task, Alpha, whose run FAILED in an OPEN batch of its own. */
async function failedInOpenBatch() {
  const project = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    areas: [{ name: 'src', globs: ['src/**'] }],
    delivery: 'pull_request',
    prTitlePrefix: 'feat(app)',
    workspaceMode: 'shared',
  });
  const task = await api().post(`/projects/${project.id}/tasks`, TaskDto, {
    title: 'Alpha',
    acceptanceCriteria: ['x'],
    areas: ['src'],
    dependsOn: [],
  });
  const { batchId, workstreamId } = daemon.state.write((ctx) => {
    const batch = insertBatch(ctx, { projectId: project.id, title: 'Alpha', baseBranch: 'main' });
    transitionBatch(ctx, batch.id, { to: 'OPEN', patch: { branch: 'tendb/alpha' } });
    const ws = insertWorkstream(ctx, task.id, {
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      batchId: batch.id,
    });
    for (const to of ['STARTING', 'RUNNING', 'FAILED'] as const)
      transitionWorkstream(ctx, ws.id, { to, fence: null });
    return { batchId: batch.id, workstreamId: ws.id };
  });
  return { project, task, batchId, workstreamId };
}

describe('POST /tasks/:id/start on a task whose run failed in an open batch', () => {
  it('reruns the same workstream in the same batch and makes no new batch', async () => {
    const { project, task, batchId, workstreamId } = await failedInOpenBatch();

    const res = await startTask(task.id, {});

    expect(res.status).toBe(201);
    expect(WorkstreamDto.parse(res.body)).toMatchObject({
      id: workstreamId,
      state: 'QUEUED',
      batchId,
    });
    const batches = await batchesOf(project.id);
    expect(batches.map((b) => [b.id, b.state])).toEqual([[batchId, 'OPEN']]);
    // The scheduler launches the queued run at once; cancel it so no lane outlives the daemon.
    await api().post(`/workstreams/${workstreamId}/cancel`, WorkstreamDto);
  });

  it('with fresh: true abandons that batch and starts the task in a new one', async () => {
    const { project, task, batchId } = await failedInOpenBatch();

    const res = await startTask(task.id, { fresh: true });

    expect(res.status).toBe(202);
    const fresh = BatchDto.parse(res.body);
    expect(fresh.id).not.toBe(batchId);
    const old = (await batchesOf(project.id)).find((b) => b.id === batchId);
    expect(old?.state).toBe('ABANDONED');
    // The repo has no origin, so the new batch's cut is refused; wait for it before the daemon stops.
    await waitForAsync(async () =>
      (await batchesOf(project.id)).every((b) => b.id !== fresh.id) ? true : undefined,
    );
  });
});

describe("POST /tasks/:id/start with an agent's token", () => {
  it('starts only a task that is Ready, or failed and started over', async () => {
    const { project, task, batchId } = await failedInOpenBatch();
    const beta = await api().post(`/projects/${project.id}/tasks`, TaskDto, {
      title: 'Beta',
      acceptanceCriteria: ['x'],
      areas: ['src'],
      dependsOn: [task.id],
    });
    const token = readFileSync(join(data.path, AGENT_SKILL_TOKEN_FILE), 'utf8');
    const agentStart = (taskId: TaskId, body: unknown) =>
      apiClient(daemon.url, token).send('POST', `/tasks/${taskId}/start`, body);

    // The window starts the first of these, as the case above shows.
    for (const [id, body] of [
      [task.id, {}],
      [beta.id, {}],
      [beta.id, { fresh: true }],
    ] as const) {
      const refused = await agentStart(id, body);
      expect(refused.status).toBe(409);
      expect(JSON.stringify(refused.body)).toContain("not ready, so it can't be started");
    }
    expect((await batchesOf(project.id)).map((b) => [b.id, b.state])).toEqual([[batchId, 'OPEN']]);

    const started = await agentStart(task.id, { fresh: true });
    expect(started.status).toBe(202);
    const fresh = BatchDto.parse(started.body);
    // The repo has no origin, so the new batch's cut is refused; wait for it before the daemon stops.
    await waitForAsync(async () =>
      (await batchesOf(project.id)).every((b) => b.id !== fresh.id) ? true : undefined,
    );
  });
});

describe('POST /tasks/:id/start on a task whose failed lane run kept its claims', () => {
  it('launches holding the failed run claims', async () => {
    const project = await api().post('/projects', ProjectDto, {
      name: 'lanes',
      repoPath: repo.path,
      gateCommand: 'true',
      areas: [{ name: 'src', globs: ['src/**'] }],
      delivery: 'local',
      workspaceMode: 'shared',
    });
    const task = await api().post(`/projects/${project.id}/tasks`, TaskDto, {
      title: 'Alpha',
      acceptanceCriteria: ['x'],
      areas: ['src'],
      dependsOn: [],
    });
    // A lane run on a branch Your folder is not on, so its park is held and it keeps its claims.
    const failed = daemon.state.write((ctx) => {
      const ws = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      patchWorkstream(ctx, ws.id, null, {
        branch: 'elsewhere',
        laneBranch: `10db/lane/${ws.id.slice(-8)}`,
      });
      const claimed = acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: ws.id,
        requests: claimRequestsForTask(task, getProject(ctx.tx, project.id)),
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      if (!claimed.ok) throw new Error('the failed run could not claim its area');
      for (const to of ['STARTING', 'RUNNING', 'FAILED'] as const)
        transitionWorkstream(ctx, ws.id, { to, fence: null });
      return ws.id;
    });

    const res = await startTask(task.id, {});

    expect(res.status).toBe(201);
    const started = WorkstreamDto.parse(res.body);
    expect(started.id).not.toBe(failed);
    await waitForAsync(() => {
      const held = activeClaims(daemon.state.db, started.id);
      return Promise.resolve(held.some((c) => c.name === 'src') ? true : undefined);
    }, 10_000);
    expect(activeClaims(daemon.state.db, failed)).toEqual([]);
    // The scheduler may launch the new run; cancel it so no lane outlives the daemon.
    await fetch(`${daemon.url}/workstreams/${started.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${daemon.token}`, [ANSWERER_HEADER]: Answerer.Builder },
    });
  });
});
