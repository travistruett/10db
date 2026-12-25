import {
  ANSWERER_HEADER,
  Answerer,
  ProjectDto,
  TaskDto,
  WorkstreamDto,
  WorkstreamState as S,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { createTempRepo, tempDir } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let daemon: RunningDaemon;
/** No lane is free until a test raises it, so a started task stays queued. */
const caps = { global: 0 };
beforeEach(async () => {
  data = tempDir('task hold');
  caps.global = 0;
  repo = createTempRepo();
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'debug',
    caffeinate: () => null,
    watch: false,
    caps,
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  data.cleanup();
});

const api = () => apiClient(daemon.url, daemon.token);

async function send(path: string) {
  const res = await fetch(`${daemon.url}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${daemon.token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      'content-type': 'application/json',
    },
    body: '{}',
  });
  return { status: res.status, body: z.unknown().parse(await res.json()) };
}

async function startedTask() {
  const project = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
  const task = await api().post(`/projects/${project.id}/tasks`, TaskDto, {
    title: 'held',
    acceptanceCriteria: ['x'],
    areas: ['src'],
  });
  const run = await api().post(`/tasks/${task.id}/start`, WorkstreamDto);
  return { project, task, run };
}

const runState = (id: string) =>
  daemon.state.db.$client.prepare('select state from workstreams where id = ?').get(id);

describe('POST /tasks/:id/hold', () => {
  it('keeps a held run out of the queue: a tick leaves it held and no lane starts', async () => {
    const { task, run } = await startedTask();
    await send(`/tasks/${task.id}/hold`);
    caps.global = 4;
    // The first tick can be spent preparing the account, so tick a few times with a lane free.
    for (let i = 0; i < 3; i++) await daemon.scheduler.tick();
    expect(runState(run.id)).toEqual({ state: S.Held });
  });
});
