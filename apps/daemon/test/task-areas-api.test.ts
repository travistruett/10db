import { ProjectDto, TaskDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { useApiDaemon } from './api-daemon';

const app = useApiDaemon('task areas');
const { api } = app;

const patch = (path: string, body: unknown) => api().send('PATCH', path, body);

async function seed() {
  const project = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: app.repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [
      { name: 'src', globs: ['src/**'] },
      { name: 'docs', globs: ['docs/**'] },
    ],
  });
  const task = await api().post(`/projects/${project.id}/tasks`, TaskDto, {
    title: 'Alpha',
    acceptanceCriteria: ['x'],
    areas: ['src'],
  });
  return { project, task };
}

describe('PATCH /tasks/:id areas', () => {
  it('refuses an area the project does not have, naming it', async () => {
    const { task } = await seed();
    const res = await patch(`/tasks/${task.id}`, { areas: ['docs', 'billing'] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('billing');
  });
});
