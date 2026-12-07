import { ConflictError, Delivery, WorkstreamState } from '@10db/contracts';
import {
  createTestStore,
  getWorkstreamRow,
  insertTask,
  insertWorkstream,
  patchProject,
  seedProject,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { retryWorkstream } from './steps';

let close: (() => void) | undefined;
afterEach(() => close?.());

// Value: protects=a retried run with no batch in a pull-request project being refused instead of
// queued; fails_when=the retry queues it, where it waits for a batch that never opens, with no card;
// why_new=escaped bug (a Spend More Attempts left a run QUEUED for ever); no_claim=a fresh start of
// the task cuts a batch.
describe('retrying a run that has no batch', () => {
  it('refuses once the project delivers by pull request, leaving the run failed', () => {
    const test = createTestStore();
    close = test.close;
    const state = createStateStore(test.store, createEventBus());
    const project = seedProject(test.store, { delivery: Delivery.Local });
    const run = state.write((ctx) => {
      const task = insertTask(ctx, project.id, {
        title: 'Build the api',
        acceptanceCriteria: ['it works'],
        areas: ['api'],
        rigor: null,
        kinds: [],
      });
      const ws = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      transitionWorkstream(ctx, ws.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, ws.id, { to: WorkstreamState.Running, fence: null });
      transitionWorkstream(ctx, ws.id, { to: WorkstreamState.Failed, fence: null });
      patchProject(ctx, project.id, { delivery: Delivery.PullRequest });
      return ws;
    });

    expect(() => retryWorkstream(state, run.id)).toThrow(ConflictError);
    expect(getWorkstreamRow(test.store.db, run.id).state).toBe(WorkstreamState.Failed);
  });
});
