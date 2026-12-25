import { TaskDto, WorkstreamDto, WorkstreamState as S } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { seedProject } from './api-client';
import { useApiDaemon } from './api-daemon';

/** No lane is free until a test raises it, so a started task stays queued. */
const caps = { global: 0 };
const app = useApiDaemon('task hold', () => {
  caps.global = 0;
  return { caps };
});
const { api, send } = app;

async function startedTask() {
  const project = await seedProject(api(), app.repo.path);
  const task = await api().post(`/projects/${project.id}/tasks`, TaskDto, {
    title: 'held',
    acceptanceCriteria: ['x'],
    areas: ['src'],
  });
  const run = await api().post(`/tasks/${task.id}/start`, WorkstreamDto);
  return { project, task, run };
}

const runState = (id: string) =>
  app.daemon.state.db.$client.prepare('select state from workstreams where id = ?').get(id);

describe('POST /tasks/:id/hold', () => {
  it('keeps a held run out of the queue: a tick leaves it held and no lane starts', async () => {
    const { task, run } = await startedTask();
    await send(`/tasks/${task.id}/hold`);
    caps.global = 4;
    // The first tick can be spent preparing the account, so tick a few times with a lane free.
    for (let i = 0; i < 3; i++) await app.daemon.scheduler.tick();
    expect(runState(run.id)).toEqual({ state: S.Held });
  });
});
