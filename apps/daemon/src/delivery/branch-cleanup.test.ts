import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BatchDto, InboxItemDto, WorkstreamState } from '@10db/contracts';
import {
  clearWorktreePath,
  getBatch,
  getInboxItem,
  insertWorkstream,
  patchWorkstream,
  setTaskStatus,
  transitionBatch,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { commitIn, opened, shipped } from '../../test/delivery-worlds';
import { ManualClock } from '../clock';
import { PrState } from '../github';
import { createInboxService, type InboxService } from '../inbox';
import { silentLogger } from '../log';
import { systemProcesses } from '../recovery';
import {
  createBranchCardAnswers,
  createPrWatch,
  recoverBatches,
  removeMergedBranches,
  type PrWatch,
} from './index';
import { removeBranch } from './branch-cleanup';
import { branchCards } from './cards';
import { raise } from './context';
import { laneTip } from './lane-branch';
import { laneBranchName } from './branch-name';
import { listStrayBranches, sweepEndedLaneBranches } from './branch-sweep';
import { retireWorktree } from './worktree-cleanup';

let h: DeliveryHarness;
let inbox: InboxService;
const watches: PrWatch[] = [];
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
  inbox = createInboxService({
    state: h.state,
    onParkedAnswer: () => undefined,
    onFlagAnswer: createBranchCardAnswers(h.ctx),
  });
});
afterEach(async () => {
  for (const w of watches.splice(0)) await w.stop();
  h.close();
});

/** Whether the local branch is in the main repository. */
const exists = (branch: string | null): boolean => h.git$('branch', '--list', branch ?? '') !== '';

/**
 * What is left of branch `name` (or of every branch under it, for a prefix ending in `/`) in the main
 * repository: local heads, remote-tracking refs and `branch.<name>` config keys, sorted.
 */
function leftOf(name: string | null): string[] {
  const of = name ?? '?';
  const refs = h
    .git$('for-each-ref', '--format=%(refname)', `refs/heads/${of}`, `refs/remotes/origin/${of}`)
    .split('\n');
  const keys = h
    .git$('config', '--local', '--name-only', '--list')
    .split('\n')
    .filter((key) =>
      of.endsWith('/')
        ? key.startsWith(`branch.${of}`)
        : key.startsWith(`branch.${of}.`) && !key.slice(`branch.${of}.`.length).includes('.'),
    );
  return [...refs, ...keys].filter(Boolean).sort();
}

/** What 10db's push leaves for `branch`: its head, its remote-tracking ref and its upstream config. */
const pushed = (branch: string | null): string[] =>
  [
    `branch.${branch ?? '?'}.merge`,
    `branch.${branch ?? '?'}.remote`,
    `refs/heads/${branch ?? '?'}`,
    `refs/remotes/origin/${branch ?? '?'}`,
  ].sort();

/** Local branch `name` made to hold one commit, with `subject`, that no other ref has. */
function holdingOwn(name: string, subject: string): string {
  const sha = h.git$('commit-tree', 'main^{tree}', '-p', 'main', '-m', subject);
  h.git$('update-ref', `refs/heads/${name}`, sha);
  return sha;
}

/** The open cards that name the branch. */
const cardsAbout = (branch: string | null): InboxItemDto[] =>
  h.cards().filter((c) => c.body.includes(branch ?? '?'));

/** Startup batch recovery as the daemon runs it, with this test's inbox. */
const recover = () =>
  recoverBatches({
    folderHold: h.ctx.folderHold,
    jobs: h.jobs,
    state: h.state,
    git: h.git,
    inbox,
    processes: systemProcesses,
    shipper: h.shipper,
    starter: h.starter,
    logger: silentLogger,
    worktrees: { ctx: { ...h.ctx, inbox }, root: h.worktreeRoot },
  });

/** A pull request watch that cleans merged branches after each round, as the daemon wires it. */
function watch(): PrWatch {
  const w = createPrWatch({
    ctx: h.ctx,
    clock: new ManualClock(),
    intervalMs: 120_000,
    afterRound: (signal) => removeMergedBranches(h.ctx, signal),
  });
  watches.push(w);
  return w;
}

describe('an abandoned task whose branch holds commits', () => {
  // Value: protects=an abandoned task's branch goes without losing its commits; fails_when=the branch
  // is left behind (cruft), or is deleted before its tip is kept so its commits can be gc'd;
  // why_new=core git: branch deletion; no_claim=a branch git has checked out, which the startup test
  // covers.
  it("deletes the branch once its tip is kept at the batch's abandoned ref, says how to bring it back, raises no card, and never removes a branch outside 10db/", async () => {
    const counted = await opened(h, { title: 'Alpha' });
    await commitIn(h, counted.batch, 'src/api/alpha-one.txt');
    const tip = await commitIn(h, counted.batch, 'src/api/alpha-two.txt');
    h.shipper.abandon(counted.batch.id);
    await h.jobs.idle();

    const branch = counted.batch.branch ?? '?';
    const ref = `refs/10db/abandoned/${counted.batch.id}`;
    expect(leftOf(branch)).toEqual([]);
    expect(h.git$('rev-parse', ref)).toBe(tip);
    expect(h.git$('show', `${ref}:src/api/alpha-one.txt`)).toBe('src/api/alpha-one.txt');
    expect(cardsAbout(branch)).toEqual([]);
    const notice = h.only(
      h.notices().filter((n) => n.key === `branch-deleted:${counted.batch.id}`),
    );
    expect(notice.line).toBe(`"Alpha" given up: ${branch} deleted`);
    expect(notice.body).toContain(`git branch kept/${branch} ${ref}`);

    // Outside 10db/ nothing is removed, and a branch that is not there is reported.
    h.git$('branch', 'precious');
    await expect(
      removeBranch(h.git, h.repo, 'precious', () => Promise.resolve(true)),
    ).resolves.toEqual({ kind: 'foreign' });
    expect(exists('precious')).toBe(true);
    await expect(
      removeBranch(h.git, h.repo, '10db/none', () => Promise.resolve(true)),
    ).resolves.toEqual({ kind: 'absent' });
  });

  it("deletes the branch of an abandoned task that never moved off its base, saying so, does not say a worktree 10db left behind was deleted, and keeps a closed batch's branch that moved off its base without a card", async () => {
    // Abandoned with no commits: the branch and the worktree go, and a notice says so.
    const { batch } = await opened(h, { title: 'Alpha' });
    const wt = batch.worktreePath ?? '';
    h.shipper.abandon(batch.id);
    await h.jobs.idle();
    expect(exists(batch.branch)).toBe(false);
    expect(existsSync(wt)).toBe(false);
    expect(cardsAbout(batch.branch)).toEqual([]);
    const notice = h.only(h.notices().filter((n) => n.key === `branch-deleted:${batch.id}`));
    expect(notice.line).toBe(`"${batch.title}" given up: ${batch.branch ?? ''} deleted`);
    expect(notice.body).toContain('no commits');
    // 10db removed the worktree (the check above), so the notice says it went with the branch.
    expect(notice.body).toContain("deleted it along with the task's copy");
    expect(notice.tone).toBe('info');
    expect(notice.taskId).toBeNull();

    // Git forgets the worktree and a person's file sits at its path: not 10db's, not empty.
    const left = (await opened(h, { title: 'Beta' })).batch;
    const leftPath = left.worktreePath ?? '';
    h.git$('worktree', 'remove', '--force', '--force', leftPath);
    mkdirSync(leftPath, { recursive: true });
    writeFileSync(join(leftPath, 'notes.txt'), 'mine\n');
    h.state.write((c) => transitionBatch(c, left.id, { to: 'ABANDONED' }));
    // The builder's Remove worktree answer, which skips the checks that would keep the directory.
    await retireWorktree(h.ctx, left.id, true);
    expect(exists(left.branch)).toBe(false);
    expect(existsSync(join(leftPath, 'notes.txt'))).toBe(true);
    const deleted = h.only(h.notices().filter((n) => n.key === `branch-deleted:${left.id}`));
    expect(deleted.line.endsWith('deleted')).toBe(true);
    expect(deleted.body).toContain('no commits');
    expect(deleted.body).not.toMatch(/worktree/i);
    // The card that says the worktree stays is still there.
    expect(
      h.cards().some((c) => c.title === "10db left a folder it doesn't recognise in place"),
    ).toBe(true);

    // A closed batch whose branch moved off its base keeps it, without a card.
    const closed = (await opened(h, { title: 'Gamma' })).batch;
    await commitIn(h, closed, 'src/api/late.txt');
    h.state.write((c) => {
      transitionBatch(c, closed.id, { to: 'SHIPPING' });
      transitionBatch(c, closed.id, { to: 'CLOSED' });
    });
    await retireWorktree(h.ctx, closed.id);
    expect(exists(closed.branch)).toBe(true);
    expect(cardsAbout(closed.branch)).toEqual([]);
  });
});

describe('a pull request closed without merging', () => {
  it('raises one card per pull request offering to delete the local branch, which stays until answered, then deletes it on Delete Branch and leaves it on Keep', async () => {
    const first = await shipped(h, { title: 'Alpha' });
    const second = await shipped(h, { title: 'Beta' });
    h.gh.setState(first.prUrl, PrState.Closed);
    h.gh.setState(second.prUrl, PrState.Closed);
    const w = watch();
    w.start();
    await w.idle();
    const closedCards = () =>
      h.cards().filter((c) => c.title.startsWith('Delete the branch of a pull request closed'));
    const cards = closedCards();
    expect(cards).toHaveLength(2);
    for (const card of cards)
      expect
        .soft(
          card.options.map((o) => o.label),
          card.title,
        )
        .toEqual(['Delete Branch', 'Keep']);
    expect(exists(first.batch.branch)).toBe(true);
    expect(exists(second.batch.branch)).toBe(true);
    // Another round raises no second card and deletes nothing.
    w.poke();
    await w.idle();
    expect(closedCards()).toHaveLength(2);
    expect(exists(first.batch.branch)).toBe(true);
    expect(exists(second.batch.branch)).toBe(true);
    const [a, b] = [
      cards.find((c) => c.body.includes(first.batch.branch ?? '?')),
      cards.find((c) => c.body.includes(second.batch.branch ?? '?')),
    ];
    if (!a || !b) throw new Error('a card per pull request expected');
    expect(leftOf(first.batch.branch)).toEqual(pushed(first.batch.branch));
    inbox.answer(a.id, { choice: 'Delete Branch' });
    inbox.answer(b.id, { choice: 'Keep' });
    await h.jobs.idle();
    expect(exists(first.batch.branch)).toBe(false);
    expect(exists(second.batch.branch)).toBe(true);
    expect(getInboxItem(h.store.db, a.id).state).toBe('RESOLVED');
    // Delete Branch takes its remote-tracking ref and config too; GitHub still holds the branch.
    expect(leftOf(first.batch.branch)).toEqual([]);
    expect(h.origin$('branch', '--list', first.batch.branch ?? '?')).not.toBe('');
    expect(leftOf(second.batch.branch)).toEqual(pushed(second.batch.branch));
  });
});

describe('a pull request that merged', () => {
  it('has its local branch deleted in the watch round that reads the merge, leaving no remote-tracking ref or branch config, and never touches a branch it did not make', async () => {
    const { batch, head: tip, prUrl } = await shipped(h);
    expect(leftOf('10db/')).toEqual(pushed(batch.branch));
    h.git$('branch', 'feature/mine');
    h.git$('branch', '10db-mine');
    h.gh.setState(prUrl, PrState.Merged);
    h.gh.setHead(prUrl, tip);
    // GitHub deletes the merged branch; 10db's own fetches never prune.
    h.origin$('branch', '-D', batch.branch ?? '?');
    const w = watch();
    w.start();
    await w.idle();
    expect(getBatch(h.store.db, batch.id).pr?.state).toBe('merged');
    expect(exists(batch.branch)).toBe(false);
    expect(h.cards()).toEqual([]);
    expect(leftOf('10db/')).toEqual([]);
    expect(exists('feature/mine')).toBe(true);
    expect(exists('10db-mine')).toBe(true);
  });

  it('deletes a branch behind the pull request head, whose commits the pull request carried, keeps a remote-tracking ref holding a commit the pull request did not carry, and leaves the branch when gh gives no head commit', async () => {
    const { batch, head: tip, prUrl } = await shipped(h, { title: 'Alpha' });
    const head = h.git$('commit-tree', `${tip}^{tree}`, '-p', tip, '-m', 'a later commit');
    const later = h.git$('commit-tree', `${tip}^{tree}`, '-p', tip, '-m', 'fetched later');
    h.git$('update-ref', `refs/remotes/origin/${batch.branch ?? '?'}`, later);
    h.gh.setState(prUrl, PrState.Merged);
    h.gh.setHead(prUrl, head);
    const headless = await shipped(h, { title: 'Beta' });
    h.gh.setHead(headless.prUrl, null);
    h.gh.setState(headless.prUrl, PrState.Merged);
    const w = watch();
    w.start();
    await w.idle();
    expect(exists(batch.branch)).toBe(false);
    expect(h.git$('rev-parse', `refs/remotes/origin/${batch.branch ?? '?'}`)).toBe(later);
    expect(leftOf(batch.branch)).toEqual([`refs/remotes/origin/${batch.branch ?? '?'}`]);
    expect(exists(headless.batch.branch)).toBe(true);
  });

  // Value: protects=a merged task's branch with commits its pull request never carried goes without
  // losing them; fails_when=the branch is swept again every round, or is deleted before its tip is
  // kept; why_new=escaped bug: six such branches were swept every two minutes; no_claim=a branch git
  // has checked out.
  it('leaves a branch checked out in the main checkout until a round after it is switched away, and deletes one that holds a commit the pull request did not carry once its tip is kept, saying how to bring it back', async () => {
    const late = await shipped(h, { title: 'Beta' });
    h.gh.setState(late.prUrl, PrState.Merged);
    h.gh.setHead(late.prUrl, late.head);
    const uncarried = h.commit('src/api/late.txt');
    h.git$('update-ref', `refs/heads/${late.batch.branch ?? ''}`, uncarried);
    const { batch, head: tip, prUrl } = await shipped(h, { title: 'Alpha' });
    h.git$('switch', '-q', batch.branch ?? '');
    h.gh.setState(prUrl, PrState.Merged);
    h.gh.setHead(prUrl, tip);
    const w = watch();
    w.start();
    await w.idle();
    expect(exists(batch.branch)).toBe(true);
    expect(exists(late.batch.branch)).toBe(false);
    const ref = `refs/10db/abandoned/${late.batch.id}`;
    expect(h.git$('rev-parse', ref)).toBe(uncarried);
    const notice = h.only(h.notices().filter((n) => n.key === `branch-deleted:${late.batch.id}`));
    expect(notice.body).toContain(`git branch kept/${late.batch.branch ?? ''} ${ref}`);
    // Switched away, the next round deletes it.
    h.git$('switch', '-q', 'main');
    w.poke();
    await w.idle();
    expect(exists(batch.branch)).toBe(false);
  });

  // Value: protects=a branch the sweep must leave is said once, with why; fails_when=every sweep logs
  // it again; why_new=escaped bug: 1,657 such lines in one day; no_claim=that it is said once across
  // daemon restarts.
  it('keeps a branch whose pull request head cannot be had, or that is checked out, saying why once however often it sweeps, and does not let it hold back the branches after it', async () => {
    const first = await shipped(h, { title: 'Alpha' });
    const second = await shipped(h, { title: 'Beta' });
    const held = await shipped(h, { title: 'Gamma' });
    h.gh.setState(first.prUrl, PrState.Merged);
    // A commit GitHub made that neither this repository nor origin has: nothing says what it holds.
    h.gh.setHead(first.prUrl, 'a'.repeat(40));
    h.gh.setState(second.prUrl, PrState.Merged);
    h.gh.setHead(second.prUrl, second.head);
    h.gh.setState(held.prUrl, PrState.Merged);
    h.gh.setHead(held.prUrl, held.head);
    h.git$('switch', '-q', held.batch.branch ?? '');
    const w = createPrWatch({ ctx: h.ctx, clock: new ManualClock(), intervalMs: 120_000 });
    watches.push(w);
    w.start();
    await w.idle();
    const said: { batchId?: string; why?: string }[] = [];
    const record = (fields: object): void => {
      said.push(fields);
    };
    const ctx = { ...h.ctx, logger: { ...silentLogger, info: record, warn: record } };
    for (let i = 0; i < 3; i++) await removeMergedBranches(ctx, new AbortController().signal);
    expect(exists(first.batch.branch)).toBe(true);
    expect(exists(second.batch.branch)).toBe(false);
    expect(exists(held.batch.branch)).toBe(true);
    const about = (id: string) => said.filter((f) => f.batchId === id).map((f) => f.why);
    expect(about(first.batch.id)).toEqual(["the pull request's head could not be fetched"]);
    expect(about(held.batch.id)).toEqual([expect.stringContaining('checked out in ')]);
  });

  it('fetches a head commit GitHub made, such as a branch update, to see the branch is behind it, and keeps the tip of a branch holding a commit the fetched head does not carry', async () => {
    /** A merged pull request whose head is a commit GitHub made on origin, after the shipped one. */
    const updated = async (title: string) => {
      const world = await shipped(h, { title });
      const { head: tip, prUrl } = world;
      const head = h.origin$('commit-tree', `${tip}^{tree}`, '-p', tip, '-m', 'Update branch');
      h.origin$('update-ref', `refs/pull/${prUrl.split('/').pop() ?? '?'}/head`, head);
      h.gh.setState(prUrl, PrState.Merged);
      h.gh.setHead(prUrl, head);
      return world.batch;
    };
    const behind = await updated('Alpha');
    const ahead = await updated('Beta');
    const late = h.commit('src/api/late.txt');
    h.git$('update-ref', `refs/heads/${ahead.branch ?? ''}`, late);
    const w = watch();
    w.start();
    await w.idle();
    expect(exists(behind.branch)).toBe(false);
    expect(h.git$('for-each-ref', `refs/10db/abandoned/${behind.id}`)).toBe('');
    expect(exists(ahead.branch)).toBe(false);
    expect(h.git$('rev-parse', `refs/10db/abandoned/${ahead.id}`)).toBe(late);
  });

  it('sweeps after a round that failed, so one pull request that breaks the watch holds nothing back', async () => {
    const merged = await shipped(h, { title: 'Alpha' });
    const open = await shipped(h, { title: 'Beta' });
    h.gh.setState(merged.prUrl, PrState.Merged);
    h.gh.setHead(merged.prUrl, merged.head);
    // Reading `open` records nothing: the write of the round fails after the merge is stored.
    h.gh.setState(open.prUrl, PrState.Merged);
    const real = h.ctx.state;
    let writes = 0;
    const ctx = {
      ...h.ctx,
      state: {
        ...real,
        write: ((fn: Parameters<typeof real.write>[0]) => {
          writes += 1;
          if (writes === 2) throw new Error('disk full');
          return real.write(fn);
        }) as typeof real.write,
      },
    };
    const w = createPrWatch({
      ctx,
      clock: new ManualClock(),
      intervalMs: 120_000,
      afterRound: (signal) => removeMergedBranches(h.ctx, signal),
    });
    watches.push(w);
    w.start();
    await w.idle();
    expect(getBatch(h.store.db, merged.batch.id).pr?.state).toBe('merged');
    expect(exists(merged.batch.branch)).toBe(false);
  });
});

describe('the sweep at startup', () => {
  it('removes the branch of a pull request already recorded as merged, keeps that of one still open, deletes a 10db branch no batch names whose tip is on main or on origin/main (which local main lags) saying where, and lists in one card the ones holding commits found nowhere else, deleting none of those', async () => {
    holdingOwn('10db/stray-one', 'only on stray one');
    holdingOwn('10db/stray-two', 'only on stray two');
    h.git$('branch', '10db/stray-on-main');
    h.git$('branch', 'feature/mine');
    const merged = await shipped(h, { title: 'Alpha' });
    const open = await shipped(h, { title: 'Beta' });
    const { batch } = await opened(h, { title: 'Gamma' });
    h.gh.setState(merged.prUrl, PrState.Merged);
    h.gh.setHead(merged.prUrl, merged.head);
    // The merge was recorded by an earlier daemon that stopped before it deleted the branch.
    const w = createPrWatch({ ctx: h.ctx, clock: new ManualClock(), intervalMs: 120_000 });
    watches.push(w);
    w.start();
    await w.idle();
    expect(exists(merged.batch.branch)).toBe(true);
    await removeMergedBranches(h.ctx, new AbortController().signal);
    expect(exists(merged.batch.branch)).toBe(false);
    expect(leftOf(merged.batch.branch)).toEqual([]);
    expect(exists(open.batch.branch)).toBe(true);

    // Local main is behind origin/main, which holds both commits; the branch is at the first.
    const first = h.git$('commit-tree', 'main^{tree}', '-p', 'main', '-m', 'merged first');
    const second = h.git$('commit-tree', 'main^{tree}', '-p', first, '-m', 'merged second');
    h.git$('update-ref', 'refs/remotes/origin/main', second);
    h.git$('update-ref', 'refs/heads/10db/goals-behind', first);
    await listStrayBranches(h.ctx);
    await listStrayBranches(h.ctx);
    const card = h.only(h.cards());
    expect(card.title).toBe('Delete 2 local branches no task owns?');
    expect(card.body).toContain('10db/stray-one (1 commit)');
    expect(card.body).toContain('only on stray one');
    expect(card.body).toContain('10db/stray-two');
    expect(card.body).not.toContain('stray-on-main');
    expect(card.body).not.toContain('goals-behind');
    expect(card.body).not.toContain('feature/mine');
    // The two whose tips are elsewhere are gone, each with one Activity line naming its tip and where.
    expect(exists('10db/stray-on-main')).toBe(false);
    expect(exists('10db/goals-behind')).toBe(false);
    const swept = h.notices().filter((n) => n.key.startsWith('branch-stray-deleted:'));
    const [behind, onMain] = swept.map((n) => n.line).sort();
    expect(behind).toBe(
      `10db/goals-behind deleted: its tip ${first.slice(0, 7)} is on origin/main`,
    );
    expect(onMain).toContain(
      `10db/stray-on-main deleted: its tip ${h.git$('rev-parse', 'main').slice(0, 7)} is on `,
    );
    expect(onMain).toContain('heads/main');
    expect(swept).toHaveLength(2);
    expect(card.body).not.toContain(batch.branch ?? '?');
    expect(card.body).not.toContain(open.batch.branch ?? '?');
    expect(exists('10db/stray-one')).toBe(true);
    expect(exists('10db/stray-two')).toBe(true);
  });

  it('Delete Them deletes exactly the listed branches, and reports one git has checked out', async () => {
    holdingOwn('10db/stray-one', 'only on one');
    holdingOwn('10db/stray-two', 'only on two');
    holdingOwn('10db/stray-held', 'only on held');
    h.git$('worktree', 'add', '-q', join(h.dataDir, 'held-worktree'), '10db/stray-held');
    await listStrayBranches(h.ctx);
    const card = h.only(h.cards());
    expect(card.options.map((o) => o.label)).toEqual(['Delete Them', 'Keep']);
    // Made after the card listed its branches: not the builder's answer to delete.
    holdingOwn('10db/stray-late', 'only on late');
    inbox.answer(card.id, { choice: 'Delete Them' });
    await h.jobs.idle();
    expect(exists('10db/stray-one')).toBe(false);
    expect(exists('10db/stray-two')).toBe(false);
    expect(exists('10db/stray-held')).toBe(true);
    expect(exists('10db/stray-late')).toBe(true);
    expect(exists('main')).toBe(true);
    const again = h.only(h.cards());
    expect(again.body).toContain('10db/stray-held (in ');
    expect(again.body).toContain('git has them checked out');
  });

  it('Keep leaves every listed branch', async () => {
    holdingOwn('10db/stray-one', 'only on one');
    await listStrayBranches(h.ctx);
    inbox.answer(h.only(h.cards()).id, { choice: 'Keep' });
    await h.jobs.idle();
    expect(exists('10db/stray-one')).toBe(true);
  });

  /**
   * An abandoned batch whose worktree is gone but whose branch was never settled: abandoned by a
   * daemon before branch cleanup, or in a shared checkout whose settle failed.
   */
  async function unsettled(title: string, commits: number): Promise<BatchDto> {
    const { batch, ws } = await opened(h, { title });
    for (let i = 0; i < commits; i++)
      await commitIn(h, batch, `src/api/${title.toLowerCase()}-${String(i)}.txt`);
    h.settle(ws.id, 'DONE');
    await h.git.removeWorktree(h.repo, batch.worktreePath ?? '');
    h.state.write((w) => {
      transitionBatch(w, batch.id, { to: 'ABANDONED' });
      clearWorktreePath(w, batch.id);
    });
    expect(exists(batch.branch)).toBe(true);
    return getBatch(h.store.db, batch.id);
  }

  it('deletes an abandoned branch holding commits found nowhere else once its tip is kept, withdrawing the card that offered to delete it, leaves one whose card was answered Keep, deletes one that never moved off its base or whose commits are all elsewhere saying so once, and leaves one whose branch is gone alone', async () => {
    const holding = await unsettled('Alpha', 3);
    const bare = await unsettled('Beta', 0);
    const gone = await unsettled('Gamma', 1);
    const merged = await unsettled('Delta', 1);
    const kept = await unsettled('Epsilon', 1);
    h.git$('branch', '-D', gone.branch ?? '');
    h.git$('update-ref', 'refs/remotes/origin/other', h.git$('rev-parse', merged.branch ?? ''));
    // Cards an earlier daemon raised offering to delete two of them; the builder kept one.
    raise(inbox, h.project.id, branchCards.checkedOut(holding, h.repo));
    raise(inbox, h.project.id, branchCards.checkedOut(kept, h.repo));
    inbox.answer(h.only(cardsAbout(kept.branch)).id, { choice: 'Keep' });
    await h.jobs.idle();
    const tip = h.git$('rev-parse', holding.branch ?? '');
    await recover();
    await recover();
    expect(exists(holding.branch)).toBe(false);
    expect(h.git$('rev-parse', `refs/10db/abandoned/${holding.id}`)).toBe(tip);
    expect(h.cards()).toEqual([]);
    expect(exists(kept.branch)).toBe(true);
    expect(exists(bare.branch)).toBe(false);
    expect(exists(merged.branch)).toBe(false);
    expect(
      h
        .notices()
        .map((n) => n.line)
        .sort(),
    ).toEqual([
      `"Alpha" given up: ${holding.branch ?? ''} deleted`,
      `"Beta" given up: ${bare.branch ?? ''} deleted`,
      `"Delta" given up: ${merged.branch ?? ''} deleted`,
    ]);
    expect(
      h.only(h.notices().filter((n) => n.key === `branch-deleted:${merged.id}`)).body,
    ).toContain('also on origin/other');
    // A tip held only by a remote-tracking ref, which a fetch may prune, is kept too.
    expect(h.git$('rev-parse', `refs/10db/abandoned/${merged.id}`)).toBe(
      h.git$('rev-parse', 'refs/remotes/origin/other'),
    );
  });

  it('leaves an abandoned branch git has checked out in the main checkout, or is rebasing there where it shows as detached, raising no card, and deletes it at the first startup after the checkout is back on main', async () => {
    const batch = await unsettled('Alpha', 2);
    h.git$('switch', '-q', batch.branch ?? '');
    await recover();
    expect(exists(batch.branch)).toBe(true);
    expect(h.cards()).toEqual([]);

    // A rebase that stops after its first pick leaves the checkout detached, mid-rebase.
    expect(() => h.git$('rebase', '-q', '--exec', 'false', 'HEAD~1')).toThrow();
    expect(h.git$('branch', '--show-current')).toBe('');
    await recover();
    expect(exists(batch.branch)).toBe(true);

    h.git$('rebase', '--abort');
    h.git$('switch', '-q', 'main');
    const tip = h.git$('rev-parse', batch.branch ?? '');
    await recover();
    expect(exists(batch.branch)).toBe(false);
    expect(h.git$('rev-parse', `refs/10db/abandoned/${batch.id}`)).toBe(tip);
  });
});

describe('the lane branches of ended runs', () => {
  /** A Commit Directly run pinned to its own lane branch holding one commit, moved to `to`. */
  function laneRun(title: string, to: WorkstreamState, sharing?: string) {
    const task = h.addTask(title);
    const id = h.state.write(
      (c) =>
        insertWorkstream(c, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } })
          .id,
    );
    const lane = sharing ?? laneBranchName(id);
    const tip = holdingOwn(lane, `${title} work`);
    h.state.write((c) => {
      patchWorkstream(c, id, null, { branch: 'main', laneBranch: lane });
    });
    h.settle(id, to);
    return { id, taskId: task.id, lane, tip };
  }

  // Value: protects=a lane branch whose run ended without landing goes, its commits kept; fails_when=a
  // cancelled run's branch is left (cruft), a failed run's branch goes while its task could still be
  // retried, or the tip is not kept so the run's commits can no longer be read; why_new=core git:
  // branch deletion; no_claim=a run that still holds claims or a task with saved work, which stay.
  it("deletes a cancelled run's branch, and a failed run's once its task is closed, keeping each tip at the run's abandoned ref its commits are still read from and a later run on the same name never moves, and leaves a failed run's whose task may be retried", async () => {
    const cancelled = laneRun('Cancelled', 'CANCELLED');
    const retryable = laneRun('Retryable', 'FAILED');
    const closed = laneRun('Closed', 'FAILED');
    h.state.write((c) => {
      setTaskStatus(c, closed.taskId, 'cancelled');
    });

    await sweepEndedLaneBranches(h.ctx, h.project.id);

    expect(exists(retryable.lane)).toBe(true);
    for (const run of [cancelled, closed]) {
      expect(exists(run.lane)).toBe(false);
      expect(h.git$('rev-parse', `refs/10db/abandoned/${run.id}`)).toBe(run.tip);
      expect(await laneTip(h.git, h.repo, { lane: run.lane, base: 'main' }, run.id)).toBe(run.tip);
    }

    // A later run on a branch of the same name: its tip is kept beside the first run's, never over it.
    const later = laneRun('Later', 'CANCELLED', cancelled.lane);
    await sweepEndedLaneBranches(h.ctx, h.project.id);
    expect(exists(cancelled.lane)).toBe(false);
    expect(h.git$('rev-parse', `refs/10db/abandoned/${cancelled.id}`)).toBe(cancelled.tip);
    expect(h.git$('rev-parse', `refs/10db/abandoned/${later.id}`)).toBe(later.tip);
  });
});
