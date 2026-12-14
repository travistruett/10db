import type { TaskId } from '@10db/contracts';
import {
  createTestStore,
  getTask,
  insertBatch,
  insertSkipFollowUp,
  insertTask,
  listTaskThread,
  recordPullRequestStatus,
  schema,
  type Store,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { startPendingSkipFollowUps } from './skip-follow-up';

// A follow-up of Run these now starts from where its source stands each time it is looked at: it waits
// on the source's open pull request, saying so on its own task, and starts once that can't be read.

let close: () => void = () => undefined;
afterEach(() => {
  close();
});

const ON_PULL_REQUEST =
  "Waiting for the source's pull request to merge or close: a second batch never ships on a branch another batch owns.";

const read = (state: 'open' | 'unknown' | 'merged') => ({
  state,
  checks: 'none' as const,
  failingChecks: [],
  checkedAt: '2026-11-14T09:00:00.000Z',
  unknownReason: null,
});

/**
 * A source run whose shipped batch has a pull request reading `prState`, null before the watcher's
 * first read, and a follow-up of it not yet started.
 */
function shippedSource(prState: 'open' | 'unknown' | null) {
  const test = createTestStore();
  close = test.close;
  const store: Store = test.store;
  const state: StateStore = createStateStore(store, createEventBus());
  const { project, workstream } = seedWorkstream(store);
  const follow = store.write((ctx) => {
    ctx.tx
      .update(schema.projects)
      .set({ delivery: 'pull_request' })
      .where(eq(schema.projects.id, project.id))
      .run();
    const batch = insertBatch(ctx, { projectId: project.id, title: 'Alpha', baseBranch: 'main' });
    ctx.tx
      .update(schema.batches)
      .set({ state: 'SHIPPED', prUrl: 'https://github.com/o/r/pull/1' })
      .where(eq(schema.batches.id, batch.id))
      .run();
    if (prState !== null) recordPullRequestStatus(ctx, batch.id, read(prState));
    ctx.tx
      .update(schema.workstreams)
      .set({ batchId: batch.id })
      .where(eq(schema.workstreams.id, workstream.id))
      .run();
    const task = insertTask(ctx, project.id, {
      title: 'Run what "Alpha" skipped',
      acceptanceCriteria: ['it ran'],
      areas: ['api'],
    });
    insertSkipFollowUp(ctx, {
      taskId: task.id,
      sourceWorkstreamId: workstream.id,
      sourceBatchId: batch.id,
    });
    return { task, batchId: batch.id };
  }).value;
  const started: TaskId[] = [];
  const deps = {
    state,
    starts: {
      join: () => {
        throw new Error('a shipped source has no batch to join');
      },
      base: (taskId: TaskId) => {
        started.push(taskId);
      },
    },
    log: silentLogger,
  };
  return {
    store,
    follow: follow.task,
    started,
    run: () => {
      startPendingSkipFollowUps(deps);
    },
    watched: (state: 'open' | 'merged') => {
      store.write((ctx) => {
        recordPullRequestStatus(ctx, follow.batchId, read(state));
      });
    },
    notices: () =>
      listTaskThread(store.db, follow.task.id)
        .filter((m) => m.kind === 'notice')
        .map((m) => m.body),
  };
}

describe('startPendingSkipFollowUps', () => {
  it('waits on an open pull request and says why on the follow-up, once', () => {
    const s = shippedSource('open');
    s.run();
    s.run();
    expect(s.started).toEqual([]);
    expect(s.notices()).toEqual([ON_PULL_REQUEST]);
  });

  // Value: protects=a follow-up sees the code it is about; fails_when=a pull request not yet read
  // counts as none and the follow-up starts from the old base; why_new=escaped bug: a change task
  // started seven seconds after its source's pull request opened; no_claim=the watcher's timing.
  it('waits quietly for the first read of the pull request, then starts once it merges', () => {
    const s = shippedSource(null);
    // Each pass reads the store afresh, so the second is what a restart sees.
    s.run();
    s.run();
    expect(s.started).toEqual([]);
    expect(s.notices()).toEqual([]);
    s.watched('open');
    s.run();
    s.watched('open');
    s.run();
    expect(s.started).toEqual([]);
    expect(s.notices()).toEqual([ON_PULL_REQUEST]);
    s.watched('merged');
    s.run();
    s.run();
    expect(s.started).toEqual([s.follow.id]);
    expect(getTask(s.store.db, s.follow.id).description).toBe('');
  });

  it("starts from the base when the pull request can't be read, saying so in its description", () => {
    const s = shippedSource('unknown');
    s.run();
    expect(s.started).toEqual([s.follow.id]);
    expect(getTask(s.store.db, s.follow.id).description).toContain(
      "10db couldn't read the source's pull request, so its work may not be on the base this follow-up starts from.",
    );
  });
});
