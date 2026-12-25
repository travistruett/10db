import {
  ANSWERER_HEADER,
  Answerer,
  BatchDto,
  ProjectDto,
  ProjectViewDto,
  TaskDto,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeAdapter, type FakeScriptBook } from '../src/sessions';
import { apiClient } from './api-client';
import { waitForAsync, gitIn, commitStep, writeStep } from './fixtures';
import { useRemoteDaemon } from './remote-daemon';

const BOOK: FakeScriptBook = {
  Alpha: [
    [
      writeStep('src/api/alpha.txt'),
      commitStep('op-alpha-0001', 'src/api/alpha.txt'),
      { do: 'turn_complete' },
    ],
  ],
  Beta: [
    [
      writeStep('src/ui/beta.txt'),
      commitStep('op-beta-00001', 'src/ui/beta.txt'),
      { do: 'turn_complete' },
    ],
  ],
};

const world = useRemoteDaemon('batch-daemon');

async function start() {
  const daemon = await world.boot(new FakeAdapter(BOOK), world.gh);
  const api = apiClient(daemon.url, daemon.token);
  const project = await api.post('/projects', ProjectDto, {
    name: 'shop',
    repoPath: world.remote.repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    defaultRigor: 'light',
    areas: [
      { name: 'api', globs: ['src/api/**'] },
      { name: 'ui', globs: ['src/ui/**'] },
    ],
    delivery: 'pull_request',
    prTitlePrefix: 'feat(app)',
  });
  const task = (title: string, area: string) =>
    api.post(`/projects/${project.id}/tasks`, TaskDto, {
      title,
      acceptanceCriteria: ['it exists'],
      areas: [area],
    });
  return { api, project, alpha: await task('Alpha', 'api'), beta: await task('Beta', 'ui') };
}

describe('batch delivery through the daemon', () => {
  it('ships a two-task batch as one pull request', async () => {
    const { api, project, alpha, beta } = await start();
    const [batch] = await api.post(`/projects/${project.id}/batches`, z.tuple([BatchDto]), {
      title: 'Greetings for everyone',
      taskIds: [alpha.id, beta.id],
    });
    expect(batch.state).toBe('CUTTING');
    const shipped = await waitForAsync(async () => {
      const view = (await api.get('/projects', z.array(ProjectViewDto))).find(
        (p) => p.id === project.id,
      );
      return view?.currentBatch?.state === 'SHIPPED' ? view.currentBatch : undefined;
    }, 30_000);
    expect(shipped).toMatchObject({
      id: batch.id,
      prUrl: 'https://github.com/acme/widgets/pull/1',
    });
    expect(world.gh.prCreates()).toEqual([
      {
        repo: 'acme/widgets',
        base: 'main',
        head: shipped.branch,
        title: 'feat(app): greetings for everyone',
      },
    ]);
    expect(gitIn(world.remote.origin.path, 'rev-parse', `refs/heads/${shipped.branch ?? ''}`)).toBe(
      gitIn(world.remote.repo.path, 'rev-parse', 'HEAD'),
    );
    expect(
      gitIn(world.remote.repo.path, 'log', '--format=%s', `${shipped.baseSha ?? ''}..HEAD`)
        .split('\n')
        .sort(),
    ).toEqual(['Add src/api/alpha.txt', 'Add src/ui/beta.txt']);
    expect(world.gh.body(shipped.prUrl ?? '')).toContain(`Shipped by 10db, batch ${shipped.id}`);
    expect(gitIn(world.remote.origin.path, 'rev-parse', 'main')).toBe(shipped.baseSha);
  });

  it('answers 202 with the batch when a task starts, and gives two racing starts one batch and one branch', async () => {
    const { api, project, alpha, beta } = await start();
    const call = (id: string) =>
      fetch(`${world.daemon?.url ?? ''}/tasks/${id}/start`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${world.daemon?.token ?? ''}`,
          [ANSWERER_HEADER]: Answerer.Builder,
        },
      });
    const [a, b] = await Promise.all([call(alpha.id), call(beta.id)]);
    // The second start joins the batch (202) or meets it still CUTTING (409); it never makes a second one.
    expect([a.status, b.status]).toContain(202);
    for (const status of [a.status, b.status]) expect([202, 409]).toContain(status);
    await waitForAsync(async () => {
      const view = (await api.get('/projects', z.array(ProjectViewDto))).find(
        (p) => p.id === project.id,
      );
      return view?.currentBatch?.state === 'SHIPPED' || view?.currentBatch?.state === 'CLOSED'
        ? true
        : undefined;
    }, 30_000);
    expect(
      gitIn(world.remote.repo.path, 'branch', '--list', '10db/*').split('\n').filter(Boolean),
    ).toHaveLength(1);
  });
});
