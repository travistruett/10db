import { execFileSync } from 'node:child_process';
import { ActivityPageDto, InboxItemDto, ProjectDto, TaskDto } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { taskListOf } from './task-list';
import { FakeGh } from './fake-gh';
import {
  createTempRepoWithOrigin,
  githubOrigin,
  isolatedGitEnv,
  NETWORK_ENV,
  tempDir,
  waitForAsync,
} from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

let data: { path: string; cleanup(): void };
let remote: ReturnType<typeof createTempRepoWithOrigin>;
let network: ReturnType<typeof githubOrigin>;
let daemon: RunningDaemon | null = null;
beforeEach(() => {
  data = tempDir('landing-daemon');
  remote = createTempRepoWithOrigin();
  network = githubOrigin(remote.repo.path, remote.origin.path);
});
afterEach(async () => {
  await daemon?.stop();
  daemon = null;
  remote.cleanup();
  network.cleanup();
  data.cleanup();
});

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], { env: isolatedGitEnv() })
    .toString()
    .trim();

/** Starts the daemon on the test's data directory; a second start finds what the first stored. */
async function boot() {
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    gh: new FakeGh(),
    networkEnv: () => ({ ...NETWORK_ENV, GIT_CONFIG_GLOBAL: network.global }),
  });
  return apiClient(daemon.url, daemon.token);
}

async function start(projectLanding?: 'merge' | 'hold') {
  const api = await boot();
  const project = await api.post('/projects', ProjectDto, {
    name: 'shop',
    repoPath: remote.repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    defaultRigor: 'light',
    areas: [{ name: 'api', globs: ['src/api/**'] }],
    delivery: 'pull_request',
    prTitlePrefix: 'feat(app)',
    ...(projectLanding ? { landing: projectLanding } : {}),
  });
  return { api, project };
}

const TASK = { title: 'Alpha', acceptanceCriteria: ['it exists'], areas: ['api'] };

/** The error the API answered a request with: its status and message. */
async function refusal(
  path: string,
  method: 'POST' | 'PATCH',
  body: unknown,
): Promise<{ status: number; message: string }> {
  const res = await fetch(`${daemon?.url ?? ''}${path}`, {
    method,
    headers: { Authorization: `Bearer ${daemon?.token ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const parsed: unknown = JSON.parse(await res.text());
  const message =
    typeof parsed === 'object' && parsed !== null && 'message' in parsed
      ? String(parsed.message)
      : '';
  return { status: res.status, message };
}

describe('where a task lands, through the API', () => {
  it('starts a task from the project default, and the default can change', async () => {
    const { api, project } = await start();
    expect(project.landing).toBe('merge');
    const merging = await api.post(`/projects/${project.id}/tasks`, TaskDto, TASK);
    expect(merging.landing).toEqual({ kind: 'base' });
    const held = await api.patch(`/projects/${project.id}`, ProjectDto, { landing: 'hold' });
    expect(held.landing).toBe('hold');
    const next = await api.post(`/projects/${project.id}/tasks`, TaskDto, TASK);
    expect(next.landing).toEqual({ kind: 'hold' });
  });

  it('keeps a branch origin has', async () => {
    const { api, project } = await start();
    git(remote.origin.path, 'branch', 'feature/x', 'main');
    const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
      ...TASK,
      landing: { kind: 'branch', branch: 'feature/x' },
    });
    expect(task.landing).toEqual({ kind: 'branch', branch: 'feature/x' });
  });

  it('refuses a branch origin does not have, in plain words, when a task is made or changed', async () => {
    const { api, project } = await start();
    const made = await refusal(`/projects/${project.id}/tasks`, 'POST', {
      ...TASK,
      landing: { kind: 'branch', branch: 'feature/nope' },
    });
    expect(made.status).toBe(400);
    expect(made.message).toBe(
      'origin has no branch named feature/nope. Create it on origin, or choose another place for this task to land.',
    );
    const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, TASK);
    const changed = await refusal(`/tasks/${task.id}`, 'PATCH', {
      landing: { kind: 'branch', branch: 'feature/nope' },
    });
    expect(changed).toMatchObject({ status: 400, message: made.message });
    expect(
      (await api.patch(`/tasks/${task.id}`, TaskDto, { landing: { kind: 'hold' } })).landing,
    ).toEqual({
      kind: 'hold',
    });
  });

  it('gives new tasks the project default branch, and an explicit landing keeps its own', async () => {
    const { api, project } = await start();
    git(remote.origin.path, 'branch', 'next', 'main');
    const set = await api.patch(`/projects/${project.id}`, ProjectDto, {
      landing: 'branch',
      landingBranch: 'next',
    });
    expect(set).toMatchObject({ landing: 'branch', landingBranch: 'next' });
    const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, TASK);
    expect(task.landing).toEqual({ kind: 'branch', branch: 'next' });
    const explicit = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
      ...TASK,
      landing: { kind: 'hold' },
    });
    expect(explicit.landing).toEqual({ kind: 'hold' });
  });

  it('refuses a default branch origin does not have, in plain words', async () => {
    const { api, project } = await start();
    const refused = await refusal(`/projects/${project.id}`, 'PATCH', {
      landing: 'branch',
      landingBranch: 'next',
    });
    expect(refused.status).toBe(400);
    expect(refused.message).toBe(
      'origin has no branch named next. Create it on origin, or choose another place for new tasks to land.',
    );
    const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, TASK);
    expect(task.landing).toEqual({ kind: 'base' });
  });

  // Tasks made while `next` was the integration branch keep landing there once it is gone; only the
  // start of the daemon moves them, so this goes through a restart.
  it('moves an open task off a branch origin has lost when the daemon starts, and says so', async () => {
    const first = await start();
    git(remote.origin.path, 'branch', 'next', 'main');
    const task = await first.api.post(`/projects/${first.project.id}/tasks`, TaskDto, {
      ...TASK,
      landing: { kind: 'branch', branch: 'next' },
    });
    await daemon?.stop();
    daemon = null;
    git(remote.origin.path, 'branch', '-D', 'next');

    const api = await boot();

    const moved = await waitForAsync(async () => {
      const tasks = await api.get(
        `/projects/${first.project.id}/tasks`,
        taskListOf(first.project.id),
      );
      return tasks.find((t) => t.id === task.id && t.landing.kind === 'base');
    });
    expect(moved.landing).toEqual({ kind: 'base' });
    const notice = await waitForAsync(
      async () =>
        (await api.get(`/activity/page?project=${first.project.id}`, ActivityPageDto)).rows.find(
          (r) => r.line.includes('no longer exists'),
        ) ?? undefined,
    );
    expect(notice.key).toBe('retired-landings:next');
    expect(notice.body).toContain(`Alpha (${task.id})`);
    expect(notice.body).toContain('next');
    const cards = (await api.get('/inbox?state=OPEN', z.array(InboxItemDto))).filter((item) =>
      item.title.includes('no longer exists'),
    );
    expect(cards).toEqual([]);
  });

  it('does not ask origin about the project base branch', async () => {
    const { api, project } = await start();
    const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
      ...TASK,
      landing: { kind: 'branch', branch: 'main' },
    });
    expect(task.landing).toEqual({ kind: 'branch', branch: 'main' });
  });
});
