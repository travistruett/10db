import { EventType, TaskDto, TaskStatus } from '@10db/contracts';
import { getTaskKeptWork, insertBatch, setTaskKeptWork } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { seedProject, seedTask } from './api-client';
import { useApiDaemon } from './api-daemon';

const app = useApiDaemon('task removal');
const { api, tasksOf, eventsAfter } = app;

const send = (method: 'POST', path: string) => api().send(method, path, {});

describe('POST /tasks/:id/remove', () => {
  it('cancels an unstarted task, emits task.changed, hides it from the list and keeps the row', async () => {
    const project = await seedProject(api(), app.repo.path);
    const keep = await seedTask(api(), project.id, 'keep');
    const gone = await seedTask(api(), project.id, 'gone');
    const head = await api().get('/events/head', z.object({ seq: z.number() }));

    const res = await send('POST', `/tasks/${gone.id}/remove`);

    expect(res.status).toBe(200);
    expect(TaskDto.parse(res.body)).toMatchObject({ id: gone.id, status: TaskStatus.Cancelled });
    expect((await tasksOf(project.id)).map((t) => t.id)).toEqual([keep.id]);
    const changed = (await eventsAfter(head.seq)).filter((e) => e.entityId === gone.id);
    expect(changed).toEqual([
      expect.objectContaining({
        type: EventType.TaskChanged,
        entityType: 'task',
        data: { status: 'cancelled' },
      }),
    ]);
    const row = app.daemon.state.db.$client
      .prepare('select status, title from tasks where id = ?')
      .get(gone.id);
    expect(row).toEqual({ status: 'cancelled', title: 'gone' });
  });

  it('with discardSavedWork keeps the saved work when the remove is refused', async () => {
    const project = await seedProject(api(), app.repo.path);
    const saved = await seedTask(api(), project.id, 'saved');
    app.daemon.state.write((ctx) => {
      setTaskKeptWork(ctx, saved.id, {
        keptSha: 'a'.repeat(40),
        keptBaseSha: 'b'.repeat(40),
        claims: [],
      });
      // A batch being cut refuses a remove in its project.
      insertBatch(ctx, {
        projectId: project.id,
        title: 'cutting',
        baseBranch: 'main',
      });
    });

    const res = await fetch(`${app.daemon.url}/tasks/${saved.id}/remove`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${app.daemon.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ discardSavedWork: true }),
    });

    expect(res.status).toBe(409);
    expect(getTaskKeptWork(app.daemon.state.db, saved.id)).not.toBeNull();
  });
});
