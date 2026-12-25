import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANSWERER_HEADER,
  Answerer,
  mintId,
  ProjectDto,
  TaskDto,
  WorkstreamChangesDto,
  WorkstreamDto,
} from '@10db/contracts';
import { insertToolOp, patchWorkstream } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { createTempRepo, isolatedGitEnv, tempDir } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let daemon: RunningDaemon;
beforeEach(async () => {
  data = tempDir('workstream changes');
  repo = createTempRepo();
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'debug',
    caffeinate: () => null,
    watch: false,
    // A tick long enough that a started task stays where the test left it.
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  data.cleanup();
});

const api = () => apiClient(daemon.url, daemon.token);
const rawGit = (...args: string[]) =>
  execFileSync('git', ['-C', repo.path, ...args], {
    env: isolatedGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();

async function get(path: string) {
  const res = await fetch(`${daemon.url}${path}`, {
    headers: { Authorization: `Bearer ${daemon.token}`, [ANSWERER_HEADER]: Answerer.Builder },
  });
  return { status: res.status, body: z.unknown().parse(await res.json()) };
}

async function startedWorkstream() {
  const project = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: null,
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
  const task = await api().post(`/projects/${project.id}/tasks`, TaskDto, {
    title: 'change things',
    acceptanceCriteria: ['x'],
    areas: ['src'],
    dependsOn: [],
  });
  return api().post(`/tasks/${task.id}/start`, WorkstreamDto);
}

describe('GET /workstreams/:id/changes', () => {
  it("answers the workstream's changes from its checkout", async () => {
    const ws = await startedWorkstream();
    const baseHead = rawGit('rev-parse', 'HEAD');
    daemon.state.write((ctx) => {
      patchWorkstream(ctx, ws.id, null, { baseHead });
    });
    writeFileSync(join(repo.path, 'feature.txt'), 'hello\nworld\n');
    rawGit('add', 'feature.txt');
    rawGit('commit', '-q', '-m', 'add feature');
    // As the run's commit tool records it: in the project's own checkout only the run's commits count.
    daemon.state.write((ctx) => {
      insertToolOp(ctx, {
        workstreamId: ws.id,
        sessionId: mintId('Session'),
        opId: 'op-changes-feature',
        tool: 'commit',
        result: { sha: rawGit('rev-parse', 'HEAD'), alreadyCommitted: false },
      });
    });

    const changes = await api().get(`/workstreams/${ws.id}/changes`, WorkstreamChangesDto);

    expect(changes.baseHead).toBe(baseHead);
    expect(changes.head).toBe(rawGit('rev-parse', 'HEAD'));
    expect(changes.commits).toEqual([changes.head]);
    expect(changes.truncated).toBe(false);
    expect(changes.diff).toContain('+world');
    expect(changes.files).toEqual([{ path: 'feature.txt', added: 2, removed: 0 }]);
  });

  it('answers 404 for a workstream that does not exist', async () => {
    const res = await get(`/workstreams/${mintId('Workstream')}/changes`);
    expect(res.status).toBe(404);
  });
});
