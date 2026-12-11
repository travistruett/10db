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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { silentLogger } from '../log';
import { systemProcesses } from '../recovery';
import { settlePrerequisiteCards } from '../stalls';
import { recoverBatches } from './index';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
afterEach(() => {
  h.close();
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

    const recovered = await recoverBatches({
      folderHold: h.ctx.folderHold,
      jobs: h.jobs,
      state: h.state,
      git: h.git,
      inbox: h.inbox,
      processes: systemProcesses,
      shipper: h.shipper,
      starter: h.starter,
      logger: silentLogger,
      worktrees: { ctx: h.ctx, root: h.worktreeRoot },
    });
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
    expect(h.only(h.cards()).title).toBe(`"Alpha" won't reach the base; 1 task waits on it`);

    h.settle(h.only(listWorkstreams(h.store.db, { batchId: held.id })).id, 'CANCELLED');
    await advance();
    expect(listBatches(h.store.db).map((b) => b.id)).toEqual([batch.id]);
    expect(isMergeWaiting(h.store.db, held.id)).toBe(false);
  });
});
