import { insertBuilderMessage, taskConversationOf } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { recordSpecs } from '../../test/runner-scenario';

// Sessions spec §9.1: a lane session names its task's conversation once the task has a thread, so
// the session row and the spec the adapter opens agree on it.

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

describe('a lane session’s conversation', () => {
  it('is its task’s thread when the builder wrote before the run', async () => {
    engine = await createTestEngine({ Alpha: [[{ do: 'turn_complete' }]] });
    const specs = recordSpecs(engine);
    const { task, workstream } = engine.addTask('Alpha');
    engine.state.write((ctx) =>
      insertBuilderMessage(ctx, task.id, { body: 'Start with the header', files: [] }),
    );
    engine.launch(workstream.id);
    await engine.runner.idle();
    const thread = taskConversationOf(engine.state.db, task.id);
    expect(thread).not.toBeNull();
    expect(specs.map((s) => s.conversationId)).toEqual([thread?.id ?? null]);
  });
});
