import { mintId } from '@10db/contracts';
import { insertPass, listSessions, schema } from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import type { BaseUpdates } from '../delivery';

let engine: TestEngine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
});

// Value: protects=a copy-setup lane's copy stays at the pass's start commit, which its teardown is pinned to;
// fails_when=a setup lane's launch brings origin's base into the copy;
// why_new=escaped bug: a setup lane merged origin into a pass copy, so its pinned teardown failed on Discard;
// no_claim=the real merge of a base into a copy is not run here (base-update tests cover it).
it('does not bring the base into the copy at the launch of a copy-setup lane', async () => {
  const launches: string[] = [];
  const baseUpdates: BaseUpdates = {
    beforeGate: () => Promise.resolve({ kind: 'up_to_date', note: null }),
    gate: (_batchId, _signal, run) => run(),
    holdsBase: () => Promise.resolve(true),
    atLaunch: (batchId) => {
      launches.push(batchId);
      return Promise.resolve({ kind: 'up_to_date', note: null });
    },
  };
  engine = await createTestEngine({ Setup: [[]] }, {}, { baseUpdates });
  const { db } = engine.store;
  const { projectId } = engine.addTask('Other').task;
  const { pass, batch: passBatch } = engine.state.write((ctx) =>
    insertPass(ctx, {
      id: mintId('Pass'),
      projectId,
      name: 'Polish',
      pageCap: 4,
      returnBranch: 'main',
      startSha: 'a'.repeat(40),
      copyId: null,
      copyState: 'gone',
      teardownCommand: null,
      teardownSha: null,
      branch: 'pass/polish',
      baseBranch: 'main',
      repo: null,
      taskIds: [],
    }),
  );
  const setup = engine.addTask('Setup', ['api'], [], undefined, passBatch.id);
  db.update(schema.tasks)
    .set({ copySetupPassId: pass.id })
    .where(eq(schema.tasks.id, setup.task.id))
    .run();
  engine.launch(setup.workstream.id);
  await engine.runner.idle();
  expect(listSessions(db, setup.workstream.id)).toHaveLength(1);
  expect(launches).toEqual([]);
});
