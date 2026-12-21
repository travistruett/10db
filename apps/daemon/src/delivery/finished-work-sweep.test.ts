import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  BatchDto,
  BatchId,
  InboxItemDto,
  PullRequestState,
  TaskId,
  WorkstreamDto,
} from '@10db/contracts';
import {
  closeTask,
  getBatch,
  getTask,
  getTaskKeptWork,
  getWorkstream,
  getWorkstreamRow,
  insertBatch,
  recordPullRequestStatus,
  setAppSetting,
  setTaskStatus,
  transitionBatch,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import {
  branchOf,
  commitIn,
  onOrigin,
  opened,
  pathOf,
  shipped,
  type Shipped,
} from '../../test/delivery-worlds';
import { ManualClock } from '../clock';
import { PrState } from '../github';
import { flagFailedRun } from '../inbox';
import { raise } from './context';
import { BranchChoice, prCards, worktreeCards, WorktreeChoice } from './cards';
import { countPrunedBackups, PRUNED_BACKUPS_FILE, readCleanupReport } from './cleanup-report';
import { createFinishedWorkSweep } from './finished-work-sweep';
import { putBackAtStart } from './kept-work-start';
import { retireWorktree } from './worktree-cleanup';

let h: DeliveryHarness;
let clock: ManualClock;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
  clock = new ManualClock();
});
afterEach(() => {
  h.close();
});

/** The sweep as the daemon wires it, on a clock the test moves. */
function createSweep(): () => Promise<void> {
  const sweep = createFinishedWorkSweep(
    { ...h.ctx, clock },
    { abandon: (batchId, reason) => h.shipper.abandon(batchId, reason) },
  );
  return async () => {
    await sweep(new AbortController().signal);
    await h.jobs.idle();
  };
}

/** A run that failed after one commit, with the card the runner raises for it. */
async function failed(
  title: string,
): Promise<{ batch: BatchDto; ws: WorkstreamDto; head: string }> {
  const { batch, ws } = await opened(h, { title });
  const head = await commitIn(h, batch, `src/api/${title.toLowerCase()}.txt`);
  h.settle(ws.id, 'FAILED');
  h.state.write((w) => {
    flagFailedRun(w, getWorkstreamRow(h.store.db, ws.id), { body: 'The gate failed' });
  });
  return { batch, ws, head };
}

const HALF_DONE = 'src/api/half-done.txt';

/** A run cancelled after one commit, with a file it never committed: its batch stays open, its work kept. */
async function cancelled(
  title: string,
  dependsOn: TaskId[] = [],
): Promise<{ batch: BatchDto; ws: WorkstreamDto }> {
  const { batch, ws } = await opened(h, { title, dependsOn });
  await commitIn(h, batch, `src/api/${title.toLowerCase()}.txt`);
  writeFileSync(join(pathOf(batch), HALF_DONE), 'edited when the run was cancelled\n');
  h.settle(ws.id, 'CANCELLED');
  h.shipper.checkBatch(batch.id);
  await h.jobs.idle();
  return { batch, ws };
}

const branchExists = (batch: BatchDto): boolean =>
  h.git$('branch', '--list', branchOf(batch)) !== '';

describe('the finished work sweep', () => {
  it("abandons a failed batch whose task was closed, saves a cancelled run's work before it gives up its copy, and leaves a failed one whose task is open", async () => {
    const dropped = await failed('Alpha');
    const wanted = await failed('Beta');
    const stopped = await cancelled('Gamma');
    // A cancelled run whose task was started again and refused: what it depends on was opened again
    // since. The refusal's Retry start goes on in the cancelled run's copy.
    const needed = h.addTask('Epsilon');
    h.state.write((w) => {
      setTaskStatus(w, needed.id, 'done');
    });
    const asked = await cancelled('Delta', [needed.id]);
    h.state.write((w) => {
      setTaskStatus(w, needed.id, 'open');
    });
    expect(() => h.starter.startTask(asked.ws.taskId)).toThrow(
      'Tasks not started: they wait on unfinished tasks',
    );
    raise(
      h.inbox,
      h.project.id,
      worktreeCards.missing(dropped.batch, pathOf(dropped.batch), 'waits'),
    );
    h.state.write((w) => closeTask(w, dropped.ws.taskId));
    // The installer's list of the backups it pruned, with a line nothing can read.
    const backup = '/Users/b/Library/Application Support/10db-backup-20261001T000000Z';
    const listed = join(h.dataDir, PRUNED_BACKUPS_FILE);
    writeFileSync(listed, `2048\t${backup}\nnot a line\n`);
    countPrunedBackups({ ...h.ctx, clock }, h.dataDir);
    expect(existsSync(listed)).toBe(false);

    const sweep = createSweep();
    await sweep();

    expect(getBatch(h.store.db, dropped.batch.id).state).toBe('ABANDONED');
    expect(existsSync(pathOf(dropped.batch))).toBe(false);
    expect(branchExists(dropped.batch)).toBe(false);
    expect(h.git$('rev-parse', `refs/10db/abandoned/${dropped.batch.id}`)).toBe(dropped.head);

    expect(getBatch(h.store.db, wanted.batch.id).state).toBe('OPEN');
    expect(existsSync(pathOf(wanted.batch))).toBe(true);
    expect(branchExists(wanted.batch)).toBe(true);
    // The dropped batch's cards are closed. Two still ask: the failed run of the task that is still
    // open, and the refused restart.
    const open = h.cards();
    expect(open).toHaveLength(2);
    expect(open.flatMap((card) => card.targets.map((t) => t.workstreamId))).toEqual([wanted.ws.id]);
    expect(open.flatMap((card) => card.detail?.['taskIds'] ?? [])).toEqual([asked.ws.taskId]);
    // That refusal closes when the prerequisite starts, so it is a status that never asks.
    const refused = open.find((card) => card.detail?.['taskIds'] !== undefined);
    expect(refused?.detail).toMatchObject({ decider: 'rule' });
    expect(refused?.detail).not.toHaveProperty('statusEscalation');

    // The cancelled run's task is still open: git holds its commit and its uncommitted file as the
    // task's saved work, so the copy goes with nothing copied aside.
    const saved = getTaskKeptWork(h.store.db, stopped.ws.taskId);
    expect(getBatch(h.store.db, stopped.batch.id).state).toBe('ABANDONED');
    expect(existsSync(pathOf(stopped.batch))).toBe(false);
    expect(branchExists(stopped.batch)).toBe(false);
    expect(h.git$('rev-parse', `refs/10db/kept/${stopped.ws.taskId}`)).toBe(saved?.keptSha);
    expect(h.git$('ls-tree', '-r', '--name-only', saved?.keptSha ?? '').split('\n')).toEqual(
      expect.arrayContaining(['src/api/gamma.txt', HALF_DONE]),
    );
    expect(existsSync(h.keptRoot)).toBe(false);

    // The refused restart's card would start its task in the other cancelled run's copy, so that copy
    // stays as the run left it, with nothing saved for the task.
    expect(getBatch(h.store.db, asked.batch.id).state).toBe('OPEN');
    expect(existsSync(join(pathOf(asked.batch), HALF_DONE))).toBe(true);
    expect(branchExists(asked.batch)).toBe(true);
    expect(getTaskKeptWork(h.store.db, asked.ws.taskId)).toBeNull();

    // Settings › Capacity reads what was removed and the space it took.
    const report = readCleanupReport(h.store.db);
    const removed = (kind: string): string[] =>
      report.recent.filter((item) => item.kind === kind).map((item) => item.name);
    expect(removed('worktree').sort()).toEqual(
      [pathOf(dropped.batch), pathOf(stopped.batch)].sort(),
    );
    expect(report.recent.at(-1)).toMatchObject({
      kind: 'backup',
      name: backup,
      bytes: 2048 * 1024,
    });
    expect(report.bytesFreed).toBeGreaterThan(2048 * 1024);
    expect(report.held).toBe(2);
    expect(report.lastSweptAt).not.toBeNull();
    // The first cleanup is the leftovers found on the update: all of the above, and nothing later.
    expect(report.firstSweep).toEqual({
      finishedAt: report.lastSweptAt,
      bytesFreed: report.bytesFreed,
      removedCount: 3,
    });

    h.state.write((w) => closeTask(w, wanted.ws.taskId));
    clock.advance(6 * 60 * 60_000);
    await sweep();

    const later = readCleanupReport(h.store.db);
    expect(later.removedCount).toBe(4);
    expect(later.firstSweep).toEqual(report.firstSweep);

    // Starting the cancelled task again cuts a new copy, and its start puts the saved work back there.
    h.starter.startTask(stopped.ws.taskId);
    await h.jobs.idle();
    const again = getWorkstream(
      h.store.db,
      getTask(h.store.db, stopped.ws.taskId).workstreamId ?? stopped.ws.id,
    );
    expect(again.batchId).not.toBe(stopped.batch.id);
    h.settle(again.id, 'STARTING');
    await putBackAtStart(h.ctx, again.id, new AbortController().signal);
    const copy = pathOf(getBatch(h.store.db, again.batchId ?? stopped.batch.id));
    expect(readFileSync(join(copy, 'src/api/gamma.txt'), 'utf8')).toBe('src/api/gamma.txt\n');
    expect(readFileSync(join(copy, HALF_DONE), 'utf8')).toBe('edited when the run was cancelled\n');
  });

  it('retries a finished batch removal every six hours, but not one the builder kept', async () => {
    h.askBeforeSaving();
    const sweep = createSweep();
    await sweep();

    const shipped = await opened(h, { title: 'Alpha' });
    await commitIn(h, shipped.batch, 'src/api/alpha.txt');
    h.settle(shipped.ws.id, 'DONE');
    h.state.write((w) => {
      transitionBatch(w, shipped.batch.id, { to: 'SHIPPING' });
      transitionBatch(w, shipped.batch.id, {
        to: 'SHIPPED',
        patch: { prUrl: 'https://github.com/acme/widgets/pull/9' },
      });
      setAppSetting(w, `checkout_pin.${shipped.batch.id}`, { kept: true });
    });

    const kept = await opened(h, { title: 'Beta' });
    writeFileSync(join(pathOf(kept.batch), 'notes.txt'), 'only here\n');
    h.settle(kept.ws.id, 'CANCELLED');
    h.state.write((w) => transitionBatch(w, kept.batch.id, { to: 'ABANDONED' }));
    await retireWorktree(h.ctx, kept.batch.id);
    h.inbox.answer(h.only(h.cards()).id, { choice: WorktreeChoice.Keep });

    await sweep();
    expect(existsSync(pathOf(shipped.batch))).toBe(true);

    clock.advance(6 * 60 * 60_000);
    await sweep();

    expect(existsSync(pathOf(shipped.batch))).toBe(false);
    expect(getBatch(h.store.db, shipped.batch.id).worktreePath).toBeNull();
    expect(existsSync(pathOf(kept.batch))).toBe(true);
    expect(h.cards()).toEqual([]);
  });

  it("deletes origin's branch of a pull request that merged or closed, but not one still open, one a teammate pushed to, or one an open batch builds on", async () => {
    const read = (batchId: BatchId, state: PullRequestState): void => {
      h.state.write((w) =>
        recordPullRequestStatus(w, batchId, {
          state,
          checks: 'passing',
          failingChecks: [],
          checkedAt: new Date().toISOString(),
          unknownReason: null,
        }),
      );
    };
    const merged = await shipped(h, { title: 'Alpha' });
    read(merged.batch.id, 'merged');
    h.gh.setState(merged.prUrl, PrState.Merged);
    const gone = await shipped(h, { title: 'Beta' });
    read(gone.batch.id, 'closed');
    h.gh.setState(gone.prUrl, PrState.Closed);
    h.git$('update-ref', '-d', `refs/remotes/origin/${branchOf(gone.batch)}`);
    const open = await shipped(h, { title: 'Gamma' });
    read(open.batch.id, 'open');
    // A teammate pushes after the merge and the builder fetches: the tracking ref follows origin,
    // while GitHub's head stays the commit the pull request merged at.
    const theirs = await shipped(h, { title: 'Delta' });
    read(theirs.batch.id, 'merged');
    h.gh.setState(theirs.prUrl, PrState.Merged);
    const theirsBranch = branchOf(theirs.batch);
    const pushedByTeammate = h.teammatePush(theirsBranch, 'src/api/theirs.txt');
    h.git$(
      'fetch',
      '-q',
      'origin',
      `+refs/heads/${theirsBranch}:refs/remotes/origin/${theirsBranch}`,
    );
    const base = await shipped(h, { title: 'Epsilon' });
    read(base.batch.id, 'closed');
    h.gh.setState(base.prUrl, PrState.Closed);
    // A stacked batch still open on top of it: its pull request targets that branch.
    h.state.write((w) =>
      insertBatch(w, { projectId: h.project.id, title: 'Zeta', baseBranch: branchOf(base.batch) }),
    );
    // The closed card tells the builder to reopen the pull request on GitHub, which needs the branch:
    // one still open, and one answered Keep.
    const closedWithCard = async (title: string): Promise<Shipped> => {
      const world = await shipped(h, { title });
      read(world.batch.id, 'closed');
      h.gh.setState(world.prUrl, PrState.Closed);
      raise(h.inbox, h.project.id, prCards.closed(getBatch(h.store.db, world.batch.id)));
      return world;
    };
    const cardOf = (world: Shipped): InboxItemDto =>
      h.only(h.cards().filter((card) => card.detail?.['batchId'] === world.batch.id));
    const asked = await closedWithCard('Eta');
    const keptByAnswer = await closedWithCard('Theta');
    h.inbox.answer(cardOf(keptByAnswer).id, { choice: BranchChoice.Keep });

    const sweep = createSweep();
    await sweep();

    expect(onOrigin(h, merged.batch.branch)).toBeNull();
    expect(onOrigin(h, gone.batch.branch)).toBeNull();
    expect(onOrigin(h, open.batch.branch)).toBe(open.head);
    expect(onOrigin(h, theirs.batch.branch)).toBe(pushedByTeammate);
    expect(h.git$('rev-parse', `refs/remotes/origin/${theirsBranch}`)).toBe(pushedByTeammate);
    expect(onOrigin(h, base.batch.branch)).toBe(base.head);
    expect(onOrigin(h, asked.batch.branch)).toBe(asked.head);
    expect(onOrigin(h, keptByAnswer.batch.branch)).toBe(keptByAnswer.head);
    const deleted = (): string[] =>
      readCleanupReport(h.store.db)
        .recent.filter((item) => item.kind === 'pushed_branch')
        .map((item) => item.name)
        .sort();
    expect(deleted()).toEqual([branchOf(merged.batch), branchOf(gone.batch)].sort());

    // Delete Branch gives the branch up, so the next sweep takes it from origin too; Keep still holds.
    h.inbox.answer(cardOf(asked).id, { choice: BranchChoice.Delete });
    clock.advance(6 * 60 * 60_000);
    await sweep();

    expect(onOrigin(h, asked.batch.branch)).toBeNull();
    expect(onOrigin(h, keptByAnswer.batch.branch)).toBe(keptByAnswer.head);
    expect(deleted()).toEqual(
      [branchOf(merged.batch), branchOf(gone.batch), branchOf(asked.batch)].sort(),
    );
  });
});
