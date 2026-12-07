import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MergeBaseResult } from '@10db/contracts';
import { getWorkstreamRow } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { checkoutOf, commitIn, opened as openedWorld } from '../../test/delivery-worlds';
import { createBaseUpdates, createLaneBaseMerges, runCommits } from './index';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

const signal = new AbortController().signal;

/** One task started in a copy of its own, its batch open. */
async function opened() {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
  const world = await openedWorld(h, { sessionStarted: true });
  return {
    ...world,
    checkout: checkoutOf(h, world.batch),
    merges: createLaneBaseMerges(h.ctx, createBaseUpdates(h.ctx)),
  };
}

describe('a lane asking for its base mid-session', () => {
  it('brings in what landed after the copy was cut, counts none of it as the run’s own, then says up to date, with no card', async () => {
    const { batch, ws, checkout, merges } = await opened();
    const main = h.teammatePush('main', 'ci-fix.txt', 'fixed\n');

    const merged = await merges.merge(batch.id, signal);

    expect(merged).toMatchObject({ result: MergeBaseResult.Merged, files: [] });
    expect(readFileSync(join(checkout, 'ci-fix.txt'), 'utf8')).toBe('fixed\n');
    const row = getWorkstreamRow(h.store.db, ws.id);
    expect(row.baseHead).toBe(main);
    const own = await runCommits({ db: h.store.db, git: h.git }, row, checkout, main, main);
    expect(own.commits).toEqual([]);

    expect(await merges.merge(batch.id, signal)).toMatchObject({
      result: MergeBaseResult.UpToDate,
    });
    expect(h.cards()).toEqual([]);
  });

  it('hands a conflict to the lane with markers in the files, and once resolved brings in what landed since', async () => {
    const { batch, checkout, merges } = await opened();
    await commitIn(h, batch, 'README.md', '# ours\n');
    h.teammatePush('main', 'README.md', '# theirs\n');

    const held = await merges.merge(batch.id, signal);

    expect(held).toMatchObject({ result: MergeBaseResult.Conflicted, files: ['README.md'] });
    expect(readFileSync(join(checkout, 'README.md'), 'utf8')).toContain('<<<<<<<');
    expect(await merges.merge(batch.id, signal)).toMatchObject({
      result: MergeBaseResult.Conflicted,
      files: ['README.md'],
    });

    await commitIn(h, batch, 'README.md', '# ours and theirs\n');
    h.teammatePush('main', 'later.txt', 'later\n');

    expect(await merges.merge(batch.id, signal)).toMatchObject({ result: MergeBaseResult.Merged });
    expect(existsSync(join(checkout, 'later.txt'))).toBe(true);
    expect(h.cards()).toEqual([]);
  });

  it('merges nothing over uncommitted changes, and names them', async () => {
    const { batch, checkout, merges } = await opened();
    h.teammatePush('main', 'ci-fix.txt', 'fixed\n');
    writeFileSync(join(checkout, 'README.md'), '# half written\n');
    const head = await h.git.head(checkout);

    expect(await merges.merge(batch.id, signal)).toMatchObject({
      result: MergeBaseResult.NotMerged,
      files: ['README.md'],
    });

    expect(await h.git.head(checkout)).toBe(head);
    expect(existsSync(join(checkout, 'ci-fix.txt'))).toBe(false);
  });
});
