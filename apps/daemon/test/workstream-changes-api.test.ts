import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mintId, ProjectDto, TaskDto, WorkstreamChangesDto, WorkstreamDto } from '@10db/contracts';
import { insertToolOp, patchWorkstream } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { gitIn } from './fixtures';
import { useApiDaemon } from './api-daemon';

const app = useApiDaemon('workstream changes');
const { api } = app;
const rawGit = (...args: string[]) => gitIn(app.repo.path, ...args);

const get = (path: string) => api().send('GET', path);

async function startedWorkstream() {
  const project = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: app.repo.path,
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
    app.daemon.state.write((ctx) => {
      patchWorkstream(ctx, ws.id, null, { baseHead });
    });
    writeFileSync(join(app.repo.path, 'feature.txt'), 'hello\nworld\n');
    rawGit('add', 'feature.txt');
    rawGit('commit', '-q', '-m', 'add feature');
    // As the run's commit tool records it: in the project's own checkout only the run's commits count.
    app.daemon.state.write((ctx) => {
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
