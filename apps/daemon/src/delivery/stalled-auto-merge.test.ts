import { getBatch, insertBatch, transitionBatch } from '@10db/db';
import type { BatchId } from '@10db/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { ManualClock } from '../clock';
import { GhError, type CheckRollupItem, type RequiredChecks } from '../github';
import { createPrWatch, type PrWatch } from './index';
import { STALLED_AUTO_MERGE_MS } from './stalled-auto-merge';

const INTERVAL = 120_000;
const MINUTE = 60_000;

let h: DeliveryHarness;
let clock: ManualClock;
const watches: PrWatch[] = [];
afterEach(async () => {
  for (const w of watches.splice(0)) await w.stop();
  h.close();
});

const passing: RequiredChecks = { state: 'passing', failing: [], pending: [], cancelled: [] };
const job = { name: 'build', link: null, jobId: null, runId: null, description: null };

/** A check run that finished `agoMs` before the clock's now. */
const finished = (agoMs: number, conclusion = 'SUCCESS'): CheckRollupItem => ({
  __typename: 'CheckRun',
  name: 'build',
  status: 'COMPLETED',
  conclusion,
  detailsUrl: 'https://github.com/acme/widgets/actions/runs/1',
  completedAt: new Date(clock.now().getTime() - agoMs).toISOString(),
});

/** A shipped batch whose pull request GitHub's auto-merge should have merged: all but the time is ready. */
function readyPr(): { id: BatchId; prUrl: string } {
  h = createDeliveryHarness();
  clock = new ManualClock();
  const prUrl = h.gh.openPr('10db/Stalled');
  const id = h.state.write((ctx) =>
    insertBatch(ctx, {
      projectId: h.project.id,
      title: 'Stalled',
      baseBranch: 'main',
      autoMerge: true,
      worktreePath: '/tmp/wt/Stalled',
    }),
  ).id;
  for (const to of ['OPEN', 'SHIPPING'] as const)
    h.state.write((ctx) => transitionBatch(ctx, id, { to }));
  h.state.write((ctx) =>
    transitionBatch(ctx, id, {
      to: 'SHIPPED',
      patch: { repo: 'acme/widgets', prUrl, branch: '10db/Stalled' },
    }),
  );
  h.gh.setHead(prUrl, 'a'.repeat(40));
  h.gh.setMergeClean(prUrl, true);
  h.gh.setAutoMergeOn(prUrl, true);
  h.gh.setRequiredChecks(prUrl, passing);
  h.gh.setChecks(prUrl, [finished(STALLED_AUTO_MERGE_MS + MINUTE)]);
  return { id, prUrl };
}

function watcher(): PrWatch {
  const w = createPrWatch({ ctx: h.ctx, clock, intervalMs: INTERVAL });
  watches.push(w);
  return w;
}

const noticeOf = (id: BatchId) =>
  getBatch(h.store.db, id).notices.find((n) => n.key === 'auto-merge-stalled');

describe('a pull request GitHub auto-merge left open', () => {
  it('is squash-merged by 10db once clean and passed ten minutes after its last check, and the batch says so', async () => {
    const { id, prUrl } = readyPr();
    // Finished nine minutes ago: not yet.
    h.gh.setChecks(prUrl, [finished(9 * MINUTE)]);
    const w = watcher();
    w.start();
    await w.idle();
    expect(h.gh.merged).toEqual([]);

    clock.advance(INTERVAL);
    await w.idle();
    expect(h.gh.merged).toEqual([prUrl]);
    expect(noticeOf(id)).toMatchObject({ tone: 'info' });
    expect(noticeOf(id)?.line).toContain('Merged by 10db');
  });

  it.each([
    [
      'auto-merge was turned off',
      (url: string) => {
        h.gh.setAutoMergeOn(url, false);
      },
    ],
    [
      'it is not clean',
      (url: string) => {
        h.gh.setMergeClean(url, false);
      },
    ],
    [
      'a required check is pending',
      (url: string) => {
        h.gh.setRequiredChecks(url, { ...passing, state: 'pending', pending: [job] });
      },
    ],
    [
      'a required check failed',
      (url: string) => {
        h.gh.setRequiredChecks(url, { ...passing, state: 'failing', failing: [job] });
        h.gh.setChecks(url, [finished(STALLED_AUTO_MERGE_MS + MINUTE, 'FAILURE')]);
      },
    ],
  ])('is never merged by 10db when %s', async (_why, spoil) => {
    const { id, prUrl } = readyPr();
    spoil(prUrl);
    const w = watcher();
    w.start();
    await w.idle();
    clock.advance(INTERVAL);
    await w.idle();
    expect(h.gh.merged).toEqual([]);
    expect(noticeOf(id)).toBeUndefined();
  });

  it('is asked of GitHub once per head when GitHub refuses, with a notice', async () => {
    const { id } = readyPr();
    h.gh.failNext.set('prMerge', new GhError('failed', 'gh pr merge failed: branch rule'));
    const w = watcher();
    w.start();
    await w.idle();
    expect(noticeOf(id)).toMatchObject({ tone: 'warning' });
    clock.advance(INTERVAL);
    await w.idle();
    expect(h.gh.calls.filter((c) => c.method === 'prMerge')).toHaveLength(1);
    expect(h.gh.merged).toEqual([]);
  });

  it('is merged pinned to the head it read, and a push in between waits for the next round without a notice', async () => {
    const { id, prUrl } = readyPr();
    const read = 'a'.repeat(40);
    h.gh.failNext.set(
      'prMerge',
      new GhError(
        'failed',
        'gh pr merge failed (exit 1): GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)',
      ),
    );
    const w = watcher();
    w.start();
    await w.idle();
    expect(h.gh.calls.find((c) => c.method === 'prMerge')?.args).toMatchObject({ headSha: read });
    expect(h.gh.merged).toEqual([]);
    expect(noticeOf(id)).toBeUndefined();

    clock.advance(INTERVAL);
    await w.idle();
    expect(h.gh.merged).toEqual([prUrl]);
  });
});
