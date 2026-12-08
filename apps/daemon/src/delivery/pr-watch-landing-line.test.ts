import { LandingProtection, type BatchId, type ProjectId } from '@10db/contracts';
import { insertBatch, transitionBatch } from '@10db/db';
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
        lineBusy: () => Promise.resolve(null),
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
});
