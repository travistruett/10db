import { ANSWERER_HEADER, Answerer, ProjectDto, TaskDto } from '@10db/contracts';
import { insertWorkstream, transitionWorkstream } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { apiClient } from './api-client';
import { createMemoryKeychain, createTempRepo } from './fixtures';
import { useApiDaemon } from './api-daemon';

let other: { path: string; cleanup(): void };
beforeEach(() => {
  other = createTempRepo();
});
// Registered before the daemon's hooks, so it runs after the daemon has stopped.
afterEach(() => {
  other.cleanup();
});

const app = useApiDaemon('project archive', () => ({
  logLevel: 'warn',
  keychain: createMemoryKeychain(),
}));

const post = (path: string) =>
  fetch(`${app.daemon.url}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${app.daemon.token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      'content-type': 'application/json',
    },
  });

describe('archiving a project through the API', () => {
  it('is refused while a task runs, and hides the project once the work is done', async () => {
    const api = apiClient(app.daemon.url, app.daemon.token);
    const project = await api.post('/projects', ProjectDto, {
      name: 'demo',
      repoPath: app.repo.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      defaultRigor: 'light',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const second = await api.post('/projects', ProjectDto, {
      name: 'second',
      repoPath: other.path,
      gateCommand: 'true',
      workspaceMode: 'shared',
      defaultRigor: 'light',
      areas: [{ name: 'src', globs: ['src/**'] }],
    });
    const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
      title: 'Alpha',
      acceptanceCriteria: ['it works'],
      areas: ['src'],
    });
    const lane = app.daemon.state.write((ctx) =>
      insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
    );

    const refused = await post(`/projects/${project.id}/archive`);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain('1 task in progress');
    expect(await api.get('/projects', z.array(ProjectDto))).toHaveLength(2);

    app.daemon.state.write((ctx) => {
      transitionWorkstream(ctx, lane.id, { to: 'CANCELLED', fence: null });
    });
    expect((await post(`/projects/${project.id}/archive`)).status).toBe(204);
    expect((await api.get('/projects', z.array(ProjectDto))).map((p) => p.id)).toEqual([second.id]);
    expect((await api.get('/projects/archived', z.array(ProjectDto))).map((p) => p.id)).toEqual([
      project.id,
    ]);

    // Adding the same folder again says where to restore it from, not that a constraint failed.
    const again = await fetch(`${app.daemon.url}/projects`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${app.daemon.token}`,
        [ANSWERER_HEADER]: Answerer.Builder,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'again',
        repoPath: app.repo.path,
        gateCommand: 'true',
        workspaceMode: 'shared',
        areas: [{ name: 'src', globs: ['src/**'] }],
      }),
    });
    expect(again.status).toBe(409);
    expect(await again.text()).toContain('restore it from Settings');

    // New work in an archived project is refused until it is restored.
    const blocked = await fetch(`${app.daemon.url}/projects/${project.id}/tasks`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${app.daemon.token}`,
        [ANSWERER_HEADER]: Answerer.Builder,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ title: 'Beta', acceptanceCriteria: ['it works'], areas: ['src'] }),
    });
    expect(blocked.status).toBe(409);
    expect(await blocked.text()).toContain('is archived');

    // The last active project is never archived, so the app never lands on first run with nothing to restore.
    const last = await post(`/projects/${second.id}/archive`);
    expect(last.status).toBe(409);
    expect(await last.text()).toContain('is your only project');

    expect((await post(`/projects/${project.id}/restore`)).status).toBe(204);
    expect(await api.get('/projects', z.array(ProjectDto))).toHaveLength(2);
  });
});
