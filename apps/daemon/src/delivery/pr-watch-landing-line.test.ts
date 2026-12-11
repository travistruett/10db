import { LandingProtection, type BatchId, type ProjectId } from '@10db/contracts';
import { getBatch, insertBatch, transitionBatch } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { ManualClock } from '../clock';
import { PrState, type RequiredChecks } from '../github';
import { insertPlannedWorkstream, planForStart } from '../team';
import { ciFixesOf } from './ci-stop';
import {
  createLandingProtections,
  PROTECTION_FAILED_MAX,
  PROTECTION_FAILED_SPACING_MS,
} from './landing-protection';
import { UNREAD_BEHIND_MAX_ROUNDS, type PullRequestLanding } from './pr-watch';
import { SHARED_FIX_WAIT_MS, waitForLeads } from './shared-ci-fix';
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
  await h.jobs.stop();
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

/**
 * The pull request fails its required `e2e` check, whose job log can be read. It names no run, so it
 * is never run again as a flaky one before a fix. Its batch gets the task a fix takes its areas from.
 */
function failsE2e({ id, prUrl }: { id: BatchId; prUrl: string }): void {
  const task = h.addTask('Work');
  h.state.write((w) => insertPlannedWorkstream(w, task.id, planForStart(w.tx, task.id), id));
  h.gh.setRequiredChecks(prUrl, {
    state: 'failing',
    failing: [
      {
        name: 'e2e',
        link: 'https://github.com/acme/widgets/actions/runs/1/job/e2e',
        jobId: 'e2e',
        runId: null,
        description: null,
      },
    ],
    pending: [],
    cancelled: [],
  });
  h.gh.setJobLog('e2e', { kind: 'ready', log: 'boom\n' });
}

const fixesOf = (id: BatchId): number => ciFixesOf(h.store.db, getBatch(h.store.db, id)).length;

/**
 * Starts a watch that fixes CI over a base already known to require up-to-date branches, and returns
 * what runs its next round `ms` later.
 */
async function watchInLine(
  lineBusy: PullRequestLanding['lineBusy'],
): Promise<(ms?: number) => Promise<void>> {
  h.gh.landingProtection = LandingProtection.UpToDate;
  const protections = createLandingProtections(h.ctx);
  await protections.refresh('acme/widgets', 'main', new AbortController().signal);
  const w = createPrWatch({
    ctx: h.ctx,
    clock,
    intervalMs: INTERVAL,
    ciFix: true,
    landing: {
      catchUp: () => undefined,
      restartCi: () => true,
      catchUpToBase: () => true,
      retryMerge: () => undefined,
      lineBusyNow: () => null,
      lineBusy,
    },
    landingLine: protections,
  });
  watches.push(w);
  w.start();
  await w.idle();
  return async (ms = INTERVAL) => {
    clock.advance(ms);
    await w.idle();
  };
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

  it('waits its turn past the shared-fix bound, and gets the bound back once the line skips it', async () => {
    const lead = shipped(h.project.id, 'Lead', 'f'.repeat(40));
    h.gh.setState(lead.prUrl, PrState.Merged);
    const held = shipped(h.project.id, 'Alpha', 'a'.repeat(40));
    failsE2e(held);
    h.state.write((ctx) => {
      const root = getBatch(ctx.tx, held.id);
      waitForLeads(ctx, root, new Map([['e2e', lead.id]]), clock.now().getTime());
    });
    // The branch can't be checked, so the line neither moves the pull request nor skips it.
    let branch: Awaited<ReturnType<PullRequestLanding['lineBusy']>> = {
      kind: 'unchecked',
      why: 'git timed out',
    };
    const round = await watchInLine(() => Promise.resolve(branch));
    await round(SHARED_FIX_WAIT_MS);
    await round();
    expect(fixesOf(held.id)).toBe(0);

    branch = { kind: 'not_free', why: 'the local branch has commits' };
    await round();
    await round();
    expect(fixesOf(held.id)).toBe(1);
  });

  it('keeps an asked base wait through unread behind counts, but not for ever', async () => {
    const held = shipped(h.project.id, 'Alpha', 'a'.repeat(40));
    failsE2e(held);
    h.gh.baseNotGreen.set('e2e', 'failing');
    const round = await watchInLine(() =>
      Promise.resolve({ kind: 'unchecked', why: 'git timed out' }),
    );
    h.gh.baseNotGreen.delete('e2e');
    await round();

    // GitHub stops saying how far behind the head is, long after the bound.
    h.gh.behindBy.delete(held.prUrl);
    await round(2 * 60 * 60_000);
    expect(fixesOf(held.id)).toBe(0);
    for (let n = 0; n < UNREAD_BEHIND_MAX_ROUNDS; n++) await round();
    expect(fixesOf(held.id)).toBe(1);
  });
});

describe('the stored landing protection', () => {
  it('goes back to unknown only after a day of failed reads, and a definite read starts over', async () => {
    const protections = createLandingProtections({ ...h.ctx, clock });
    const read = (): Promise<LandingProtection> =>
      protections.refresh('acme/widgets', 'main', new AbortController().signal);
    const failedHourly = async (times: number): Promise<LandingProtection> => {
      let stored = protections.stored('acme/widgets', 'main');
      for (let n = 0; n < times; n++) {
        clock.advance(PROTECTION_FAILED_SPACING_MS);
        await read();
        // A second failed read inside the hour does not count.
        stored = await read();
      }
      return stored;
    };
    h.gh.landingProtection = LandingProtection.UpToDate;
    await read();
    h.gh.landingProtection = LandingProtection.Unknown;
    expect(await failedHourly(PROTECTION_FAILED_MAX - 1)).toBe(LandingProtection.UpToDate);

    h.gh.landingProtection = LandingProtection.UpToDate;
    await read();
    h.gh.landingProtection = LandingProtection.Unknown;
    expect(await failedHourly(PROTECTION_FAILED_MAX - 1)).toBe(LandingProtection.UpToDate);
    expect(await failedHourly(1)).toBe(LandingProtection.Unknown);
    expect(protections.stored('acme/widgets', 'main')).toBe(LandingProtection.Unknown);
  });
});
