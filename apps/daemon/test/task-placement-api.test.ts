import { ProjectDto, TaskDto } from '@10db/contracts';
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
beforeEach(async () => {
  data = tempDir('task placement');
  repo = createTempRepo();
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  data.cleanup();
});

const api = () => apiClient(daemon.url, daemon.token);

async function project(extra: Record<string, unknown> = {}) {
  const a = api();
  return a.post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    defaultRigor: 'light',
    areas: [
      { name: 'app', globs: ['app/**'] },
      { name: 'contracts', globs: ['contracts/**'] },
    ],
    delivery: 'pull_request',
    prTitlePrefix: 'feat(app)',
    ...extra,
  });
}

interface Made {
  readonly areas: string[];
  /** The keys of the kinds the task is made with. */
  readonly kinds?: string[];
  readonly workspaceMode?: 'shared' | 'worktree';
}
const base = { title: 'Alpha', acceptanceCriteria: ['it exists'] };

function make(projectId: string, made: Made) {
  const { kinds = [], ...rest } = made;
  return api().post(`/projects/${projectId}/tasks`, TaskDto, {
    ...base,
    ...rest,
    kinds: kinds.map((key) => ({ key, source: 'builder' })),
  });
}

describe('the placement proposed when a task is made', () => {
  it("follows the project's default, separate copies unless asked otherwise, and its isolate list, which the project API reads and changes", async () => {
    const created = await project();
    expect(created.workspaceMode).toBe('worktree');
    expect(created.isolate).toEqual(['migrations', 'deps']);
    const task = { areas: ['contracts'] };
    expect(await make(created.id, task)).toMatchObject({
      workspaceMode: 'worktree',
      placementReason: null,
    });
    const local = createTempRepo();
    const gateless = createTempRepo();
    try {
      expect(
        await project({ name: 'local', repoPath: local.path, delivery: 'local' }),
      ).toMatchObject({ workspaceMode: 'worktree', localCopies: true });
      expect(
        await project({
          name: 'gateless',
          repoPath: gateless.path,
          delivery: 'local',
          gateCommand: null,
        }),
      ).toMatchObject({ workspaceMode: 'shared', localCopies: false });
    } finally {
      local.cleanup();
      gateless.cleanup();
    }
    const changed = await api().patch(`/projects/${created.id}`, ProjectDto, {
      workspaceMode: 'shared',
      isolate: ['migrations', 'deps', 'contracts'],
    });
    expect(changed.isolate).toEqual(['migrations', 'deps', 'contracts']);
    const listed = (await api().get('/projects', z.array(ProjectDto))).find(
      (p) => p.id === created.id,
    );
    expect(listed?.isolate).toEqual(['migrations', 'deps', 'contracts']);
    expect(await make(created.id, { ...task, kinds: ['migration'] })).toMatchObject({
      workspaceMode: 'worktree',
      placementReason: 'touches contracts, migrations',
    });
  });
});
