import { LandingProtection, type BatchId, type ProjectId } from '@10db/contracts';
import { getBatch, insertBatch, transitionBatch } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { ManualClock } from '../clock';
import { PrState, type RequiredChecks } from '../github';
import { createLandingProtections } from './landing-protection';
import { createPrWatch, type PrWatch } from './index';

// Two of 10db's pull requests on a base that requires up-to-date branches, both behind it: the watch
// moves one at a time, the lower number first, and the next only after that one has landed.

const INTERVAL = 120_000;
const requiredOf = (state: RequiredChecks['state']): RequiredChecks => ({
  state,
  failing: [],
  pending: [],
  cancelled: [],
});

let h: DeliveryHarness;
let clock: ManualClock;
const watches: PrWatch[] = [];
beforeEach(() => {
  h = createDeliveryHarness();
  clock = new ManualClock();
});
afterEach(async () => {
  for (const w of watches.splice(0)) await w.stop();
  h.close();
});

function shipped(
  projectId: ProjectId,
  title: string,
  head: string,
): { id: BatchId; prUrl: string } {
  const prUrl = h.gh.openPr(`10db/${title}`, PrState.Open, 'main');
  const id = h.state.write((ctx) =>
    insertBatch(ctx, {
      projectId,
      title,
      baseBranch: 'main',
      autoMerge: true,
      worktreePath: `/tmp/wt/${title}`,
    }),
  ).id;
  for (const to of ['OPEN', 'SHIPPING'] as const)
    h.state.write((ctx) => transitionBatch(ctx, id, { to }));
  h.state.write((ctx) =>
    transitionBatch(ctx, id, {
      to: 'SHIPPED',
      patch: { repo: 'acme/widgets', prUrl, branch: `10db/${title}` },
    }),
  );
  h.gh.setHead(prUrl, head);
  h.gh.behindBy.set(prUrl, 3);
  h.gh.setRequiredChecks(prUrl, requiredOf('passing'));
  return { id, prUrl };
}

describe('the landing line in the pull request watch', () => {
  it('moves one behind pull request at a time, the lower number first, and the next once it has landed', async () => {
    h.gh.landingProtection = LandingProtection.UpToDate;
    const first = shipped(h.project.id, 'Alpha', 'a'.repeat(40));
    shipped(h.project.id, 'Beta', 'b'.repeat(40));
    const w = createPrWatch({
      ctx: h.ctx,
      clock,
      intervalMs: INTERVAL,
      landing: {
        catchUp: () => undefined,
        restartCi: () => true,
        catchUpToBase: () => true,
        retryMerge: () => undefined,
        lineBusyNow: () => null,
        lineBusy: () => Promise.resolve({ kind: 'free' }),
      },
      landingLine: createLandingProtections(h.ctx),
    });
    watches.push(w);
    const round = async (): Promise<void> => {
      clock.advance(INTERVAL);
      await w.idle();
    };
    w.start();
    await w.idle();
    expect(h.gh.updates).toEqual([
      { repo: 'acme/widgets', number: 1, expectedHeadSha: 'a'.repeat(40) },
    ]);

    // GitHub took the update: the head is a merge commit on the latest base, its checks running.
    h.gh.setHead(first.prUrl, 'c'.repeat(40));
    h.gh.behindBy.set(first.prUrl, 0);
    h.gh.setRequiredChecks(first.prUrl, requiredOf('pending'));
    await round();
    await round();
    expect(h.gh.updates).toHaveLength(1);

    h.gh.setState(first.prUrl, PrState.Merged);
    await round();
    expect(h.gh.updates.map((u) => u.number)).toEqual([1, 2]);
    expect(h.gh.updates[1]?.expectedHeadSha).toBe('b'.repeat(40));
  });

  it('leaves a pull request whose local branch is not free out of the line, and moves the next in the same round', async () => {
    h.gh.landingProtection = LandingProtection.UpToDate;
    const ahead = shipped(h.project.id, 'Alpha', 'a'.repeat(40));
    shipped(h.project.id, 'Beta', 'b'.repeat(40));
    const w = createPrWatch({
      ctx: h.ctx,
      clock,
      intervalMs: INTERVAL,
      landing: {
        catchUp: () => undefined,
        restartCi: () => true,
        catchUpToBase: () => true,
        retryMerge: () => undefined,
        lineBusyNow: () => null,
        lineBusy: (id) =>
          Promise.resolve(
            id === ahead.id
              ? { kind: 'not_free', why: 'the local branch has commits' }
              : { kind: 'free' },
          ),
      },
      landingLine: createLandingProtections(h.ctx),
    });
    watches.push(w);
    w.start();
    await w.idle();
    expect(h.gh.updates.map((u) => u.number)).toEqual([2]);
    expect(getBatch(h.store.db, ahead.id).notices.map((n) => n.key)).toEqual([
      'landing-line-branch',
    ]);
  });

  it('waits, and skips nothing, when the local branch could not be checked', async () => {
    h.gh.landingProtection = LandingProtection.UpToDate;
    const unchecked = shipped(h.project.id, 'Alpha', 'a'.repeat(40));
    shipped(h.project.id, 'Beta', 'b'.repeat(40));
    const w = createPrWatch({
      ctx: h.ctx,
      clock,
      intervalMs: INTERVAL,
      landing: {
        catchUp: () => undefined,
        restartCi: () => true,
        catchUpToBase: () => true,
        retryMerge: () => undefined,
        lineBusyNow: () => null,
        lineBusy: (id) =>
          Promise.resolve(
            id === unchecked.id ? { kind: 'unchecked', why: 'git timed out' } : { kind: 'free' },
          ),
      },
      landingLine: createLandingProtections(h.ctx),
    });
    watches.push(w);
    w.start();
    await w.idle();
    // The lower number waits for its check: the next is not moved past it, and nothing is skipped.
    expect(h.gh.updates).toEqual([]);
    expect(getBatch(h.store.db, unchecked.id).notices).toEqual([]);
  });

  it('gives a recovered base the catch-up it always had when the line will not move the pull request', async () => {
    h.gh.landingProtection = LandingProtection.UpToDate;
    const { prUrl } = shipped(h.project.id, 'Alpha', 'a'.repeat(40));
    // Up to date with the base, failing a check the base fails too: nothing for the line to move.
    h.gh.behindBy.set(prUrl, 0);
    const failing = {
      name: 'e2e',
      link: 'https://github.com/acme/widgets/actions/runs/1/job/e2e',
      jobId: 'e2e',
      runId: '1',
      description: null,
    };
    h.gh.setRequiredChecks(prUrl, {
      state: 'failing',
      failing: [failing],
      pending: [],
      cancelled: [],
    });
    h.gh.setJobLog('e2e', { kind: 'ready', log: 'boom\n' });
    h.gh.baseNotGreen.set('e2e', 'failing');
    const asked: string[] = [];
    const w = createPrWatch({
      ctx: h.ctx,
      clock,
      intervalMs: INTERVAL,
      ciFix: true,
      landing: {
        catchUp: () => undefined,
        restartCi: () => true,
        catchUpToBase: (id) => asked.push(id) > 0,
        retryMerge: () => undefined,
        lineBusyNow: () => null,
        lineBusy: () => Promise.resolve({ kind: 'free' }),
      },
      landingLine: createLandingProtections(h.ctx),
    });
    watches.push(w);
    w.start();
    await w.idle();
    expect(asked).toEqual([]);
    h.gh.baseNotGreen.delete('e2e');
    clock.advance(INTERVAL);
    await w.idle();
    expect(asked).toHaveLength(1);
  });
});
