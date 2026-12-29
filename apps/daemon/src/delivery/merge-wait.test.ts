import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { BatchId, PullRequestState, TaskDto } from '@10db/contracts';
import {
  getBatch,
  isMergeWaiting,
  listBatches,
  listWorkstreams,
  recordPullRequestStatus,
  transitionBatch,
} from '@10db/db';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDeliveryHarness,
  type DeliveryHarness,
  recoverOn,
} from '../../test/delivery-harness';
import { settlePrerequisiteCards } from '../stalls';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
/** Starts one task as its own batch and waits for any cut. */
async function started(task: TaskDto, ...more: TaskDto[]) {
  const batch = h.only(
    h.starter.startBatch(h.project.id, {
      title: task.title,
      taskIds: [task, ...more].map((t) => t.id),
    }),
  );
  await h.jobs.idle();
  return getBatch(h.store.db, batch.id);
}

/** What the pull request watch stores once it has read the batch's pull request. */
function watched(batchId: BatchId, state: PullRequestState): void {
  h.state.write((c) => {
    recordPullRequestStatus(c, batchId, {
      state,
      checks: 'passing',
      failingChecks: [],
      checkedAt: c.now,
      unknownReason: null,
    });
  });
}

/** Alpha, finished and shipped, with its pull request open. */
async function shippedPrerequisite() {
  const alpha = h.addTask('Alpha');
  const batch = await started(alpha);
  h.settle(h.only(listWorkstreams(h.store.db, { batchId: batch.id })).id, 'DONE');
  const url = h.gh.openPr(batch.branch ?? '');
  h.state.write((c) => {
    transitionBatch(c, batch.id, { to: 'SHIPPING' });
    transitionBatch(c, batch.id, { to: 'SHIPPED', patch: { prUrl: url } });
  });
  watched(batch.id, 'open');
  return { alpha, batch, url };
}

/** Moves every held batch on, as a batch, run or task change does, and waits for any cut. */
async function advance(): Promise<void> {
  h.starter.advanceMergeWaits();
  await h.jobs.idle();
}

const states = (batchId: BatchId) => listWorkstreams(h.store.db, { batchId }).map((w) => w.state);

describe('a start behind a prerequisite whose pull request is open', () => {
  it('waits uncut, is left alone by a restart, and is cut on the merged base', async () => {
    const { alpha, batch, url } = await shippedPrerequisite();
    const beta = h.addTask('Beta', { areas: ['ui'], dependsOn: [alpha.id] });
    const gamma = h.addTask('Gamma', { areas: ['ui'], dependsOn: [beta.id] });
    const held = await started(beta, gamma);
    expect(held.state).toBe('CUTTING');
    expect(states(held.id)).toEqual(['QUEUED', 'QUEUED']);
    expect(h.cards()).toEqual([]);

    const recovered = await recoverOn(h);
    await advance();
    expect(recovered).toMatchObject({ recut: [], deleted: [] });
    expect(getBatch(h.store.db, held.id).state).toBe('CUTTING');

    h.teammatePush('main', 'src/api/alpha.ts');
    h.gh.setState(url, 'MERGED');
    watched(batch.id, 'merged');
    await advance();
    const opened = getBatch(h.store.db, held.id);
    expect(opened.state).toBe('OPEN');
    expect(existsSync(join(opened.worktreePath ?? '', 'src/api/alpha.ts'))).toBe(true);
    expect(states(held.id)).toEqual(['QUEUED', 'QUEUED']);
    expect(h.cards()).toEqual([]);
  });

  it('holds a start that may wait for an unfinished one, and cuts it once that one is merged', async () => {
    const alpha = h.addTask('Alpha');
    const first = await started(alpha);
    const beta = h.addTask('Beta', { areas: ['ui'], dependsOn: [alpha.id] });
    const held = h.starter.startTask(beta.id, { afterDependencies: true });
    await advance();
    expect(getBatch(h.store.db, held.id).state).toBe('CUTTING');
    expect(states(held.id)).toEqual(['QUEUED']);
    expect(h.cards()).toEqual([]);

    h.settle(h.only(listWorkstreams(h.store.db, { batchId: first.id })).id, 'DONE');
    const url = h.gh.openPr(first.branch ?? '');
    h.state.write((c) => {
      transitionBatch(c, first.id, { to: 'SHIPPING' });
      transitionBatch(c, first.id, { to: 'SHIPPED', patch: { prUrl: url } });
    });
    h.gh.setState(url, 'MERGED');
    watched(first.id, 'merged');
    await advance();
    expect(getBatch(h.store.db, held.id).state).toBe('OPEN');
  });

  it('keeps waiting under one card once that pull request closes, and goes with its last run', async () => {
    const { alpha, batch, url } = await shippedPrerequisite();
    const held = await started(h.addTask('Beta', { areas: ['ui'], dependsOn: [alpha.id] }));
    h.gh.setState(url, 'CLOSED');
    watched(batch.id, 'closed');
    await advance();
    settlePrerequisiteCards(h.state, h.project.id);
    settlePrerequisiteCards(h.state, h.project.id);
    expect(getBatch(h.store.db, held.id).state).toBe('CUTTING');
    expect(states(held.id)).toEqual(['QUEUED']);
    expect(h.only(h.cards()).title).toBe("1 task is waiting on a task that won't be merged");

    h.settle(h.only(listWorkstreams(h.store.db, { batchId: held.id })).id, 'CANCELLED');
    await advance();
    expect(listBatches(h.store.db).map((b) => b.id)).toEqual([batch.id]);
    expect(isMergeWaiting(h.store.db, held.id)).toBe(false);
  });
});
