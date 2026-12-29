import { TaskStatus, WorkstreamState } from '@10db/contracts';
import { getTask, getWorkstream, listEventsAfter } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { waitFor } from '../../test/fixtures';
import { createMarkDone } from './mark-done';

const PR = 'https://github.com/acme/widgets/pull/1934';

let engine: TestEngine;
afterEach(async () => {
  await engine.runner.idle();
});

describe('a task another pull request did', () => {
  it('stops the run working on it and records why', async () => {
    engine = await createTestEngine({ Alpha: [[{ do: 'hang' }]] });
    const { task, workstream } = engine.addTask('Alpha');
    const markDone = createMarkDone({
      state: engine.state,
      inbox: engine.inbox,
      cancelRun: (id, reason) => engine.runner.cancel(id, reason),
      checkBatch: () => undefined,
    });
    engine.launch(workstream.id);
    await waitFor(
      () => getWorkstream(engine.store.db, workstream.id).currentSessionId ?? undefined,
    );

    await markDone(task.id, PR);

    expect(getTask(engine.store.db, task.id).status).toBe(TaskStatus.Done);
    expect(getWorkstream(engine.store.db, workstream.id).state).toBe(WorkstreamState.Cancelled);
    expect(listEventsAfter(engine.store.db, 0, 1000).map((event) => event.data)).toContainEqual(
      expect.objectContaining({
        to: WorkstreamState.Cancelled,
        reason: `its work already merged in ${PR}`,
      }),
    );
  });
});
