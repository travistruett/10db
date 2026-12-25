import { ANSWERER_HEADER, Answerer } from '@10db/contracts';
import { getTaskKeptWork, insertBatch, setTaskKeptWork } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { seedProject, seedTask } from './api-client';
import { useApiDaemon } from './api-daemon';

const app = useApiDaemon('task removal');
const { api } = app;

describe('POST /tasks/:id/remove', () => {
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
      headers: {
        Authorization: `Bearer ${app.daemon.token}`,
        [ANSWERER_HEADER]: Answerer.Builder,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ discardSavedWork: true }),
    });

    expect(res.status).toBe(409);
    expect(getTaskKeptWork(app.daemon.state.db, saved.id)).not.toBeNull();
  });
});
