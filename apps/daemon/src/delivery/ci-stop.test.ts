import {
  BoardStatus,
  type BatchDto,
  type InboxItemDto,
  type RequiredCheckJobDto,
  type WorkstreamId,
} from '@10db/contracts';
import { findOpenByFoldKey, getBatch, listBatches, listTasks, listWorkstreams } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { shipped } from '../../test/delivery-worlds';
import { ManualClock } from '../clock';
import { GhError } from '../github';
import { readCiOutOfMoves } from './ci-stop';
import { createCiStopAnswers, createPrWatch, resumeCiStopAnswers, type PrWatch } from './index';

const INTERVAL = 120_000;

let h: DeliveryHarness;
let clock: ManualClock;
const watches: PrWatch[] = [];
/** The workstreams the fake runner was asked to cancel, in order. */
let cancelled: WorkstreamId[];
beforeEach(() => {
  clock = new ManualClock();
  // The store's writes read the watch's clock, so a stop's time moves with the rounds.
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false, clock });
  cancelled = [];
  broughtIn = [];
});
afterEach(async () => {
  for (const w of watches.splice(0)) await w.stop();
  h.close();
});

/** The base merges 10db was asked for, as the shipper's catch-up is asked to make them. */
let broughtIn: BatchDto['id'][];

/** A watch that fixes and ends fixes as the daemon's does; the runner is a fake that ends a session. */
function watcher(withLanding = false): PrWatch {
  const w = createPrWatch({
    ctx: h.ctx,
    clock,
    intervalMs: INTERVAL,
    ciFix: true,
    ...(withLanding
      ? {
          landing: {
            catchUp: () => undefined,
            restartCi: () => true,
            catchUpToBase: (id: BatchDto['id']) => broughtIn.push(id) > 0,
            retryMerge: () => undefined,
            lineBusyNow: () => null,
            lineBusy: () => Promise.resolve({ kind: 'free' as const }),
          },
        }
      : {}),
    endFixes: {
      cancel: (id) => {
        cancelled.push(id);
        h.running.delete(id);
        h.settle(id, 'CANCELLED');
        return Promise.resolve();
      },
      abandon: (id) => h.shipper.abandon(id),
    },
  });
  watches.push(w);
  return w;
}

const round = async (w: PrWatch): Promise<void> => {
  clock.advance(INTERVAL);
  await w.idle();
  await h.jobs.idle();
};

async function begin(w: PrWatch): Promise<void> {
  w.start();
  await w.idle();
  await h.jobs.idle();
}

const job = (name: string, jobId: string | null = '77'): RequiredCheckJobDto => ({
  name,
  link:
    jobId === null
      ? 'https://ci.example.com/build/1'
      : `https://github.com/acme/widgets/actions/runs/1/job/${jobId}`,
  jobId,
  runId: jobId === null ? null : '1',
  description: null,
});

function fails(prUrl: string, ...jobs: RequiredCheckJobDto[]): void {
  h.gh.setRequiredChecks(prUrl, { state: 'failing', failing: jobs, pending: [], cancelled: [] });
}

const fixBatches = (root: BatchDto): BatchDto[] =>
  listBatches(h.store.db, {}).filter((b) => b.ciFixOf === root.id);
const stopCards = (): InboxItemDto[] =>
  h.cards().filter((c) => c.title.startsWith('CI still fails'));
const outOfMovesCards = (): InboxItemDto[] =>
  h.cards().filter((c) => c.detail?.['outOfMoves'] !== undefined);
/** Whether the root's tasks show that 10db will ask about the stop later. */
const hasPendingNotice = (root: BatchDto): boolean =>
  getBatch(h.store.db, root.id).notices.some((n) => n.key === 'ci-out-of-moves');

/** Moves the clock to `minutes` after `from` and runs one round of the watch then. */
async function roundAt(w: PrWatch, from: number, minutes: number): Promise<void> {
  clock.advance(from + minutes * 60_000 - clock.now().getTime());
  await w.idle();
  w.poke();
  await w.idle();
  await h.jobs.idle();
}

/** Fixes twice without help, so the third failing head stops at the limit; resolves the stop's time. */
async function stoppedAtLimit(root: BatchDto, w: PrWatch): Promise<number> {
  const prUrl = root.prUrl ?? '';
  for (const id of ['77', '78']) h.gh.setJobLog(id, { kind: 'ready', log: 'boom\n' });
  await failsAfterRerun(w, prUrl, () => begin(w), job('build', '76'), job('build'));
  await finishFix(h.only(fixBatches(root)));
  pushedHead(root, 'one.txt');
  // Each new head is run again once too.
  await failsAfterRerun(w, prUrl, () => round(w), job('build'), job('build', '78'));
  expect(fixBatches(root)).toHaveLength(2);
  await finishFix(fixBatches(root).find((b) => b.state === 'OPEN') ?? root);
  pushedHead(root, 'two.txt');
  expect(getBatch(h.store.db, root.id).ciStopped).toBeNull();
  expect(stopCards()).toEqual([]);

  await failsAfterRerun(w, prUrl, () => round(w), job('build', '78'), job('build'));

  expect(getBatch(h.store.db, root.id).ciStopped).toBe('limit');
  return clock.now().getTime();
}
/** Whether the open card folds under `ci-stopped:<root>`. */
const hasStopKey = (root: BatchDto): boolean =>
  findOpenByFoldKey(h.store.db, h.project.id, `ci-stopped:${root.id}`) !== undefined;
const alphaStatus = (): string | undefined =>
  listTasks(h.store.db, h.project.id).find((t) => t.title === 'Alpha')?.boardStatus;

/**
 * The head's failure that `step` reads (`first`) is run again once, with no fix and no card; the
 * next round reads the rerun's own failure, `again`.
 */
async function failsAfterRerun(
  w: PrWatch,
  prUrl: string,
  step: () => Promise<void>,
  first: RequiredCheckJobDto,
  again: RequiredCheckJobDto,
): Promise<void> {
  const before = h.gh.reruns.length;
  fails(prUrl, first);
  await step();
  expect(h.gh.reruns.length).toBe(before + 1);
  fails(prUrl, again);
  await round(w);
}

/** The fix ends having changed nothing, as a session that found nothing to fix does. */
async function finishFix(fix: BatchDto): Promise<void> {
  const ws = h.only(listWorkstreams(h.store.db, { batchId: fix.id }));
  h.settle(ws.id, 'DONE');
  h.shipper.checkBatch(fix.id);
  await h.jobs.idle();
  expect(getBatch(h.store.db, fix.id).state).toBe('CLOSED');
}

/** A commit someone pushed on top of the pull request's branch: a new head for CI to fail on. */
function pushedHead(root: BatchDto, message: string): string {
  const branch = root.branch ?? '';
  const parent = h.origin$('rev-parse', branch);
  const sha = h.git$('commit-tree', `${parent}^{tree}`, '-p', parent, '-m', message);
  h.git$('push', '-q', 'origin', `${sha}:refs/heads/${branch}`);
  h.gh.setHead(root.prUrl ?? '', sha);
  return sha;
}

describe('stopping after fixes that did not help', () => {
  it('stops after two fixes: Blocked, a notice, and one out-of-moves card 30 minutes later', async () => {
    const { batch: root } = await shipped(h);
    const w = watcher();
    const stop = await stoppedAtLimit(root, w);

    expect(fixBatches(root)).toHaveLength(2);
    expect(alphaStatus()).toBe(BoardStatus.Blocked);
    expect(h.cards().filter((c) => c.title.includes('CI'))).toEqual([]);
    expect(hasPendingNotice(root)).toBe(true);

    // The required check can summarize several jobs. A different workflow is not evidence for it.
    const failedJob = (name: string, run: string) =>
      ({
        __typename: 'CheckRun',
        name,
        status: 'COMPLETED',
        conclusion: 'FAILURE',
        detailsUrl: `https://github.com/acme/widgets/actions/runs/${run}/job/81`,
      }) as const;
    h.gh.setChecks(root.prUrl ?? '', [failedJob('typecheck', '1'), failedJob('preview', '2')]);
    await roundAt(w, stop, 29);
    expect(outOfMovesCards()).toEqual([]);

    await roundAt(w, stop, 30);
    const card = h.only(outOfMovesCards());
    expect(hasStopKey(root)).toBe(true);
    expect(hasPendingNotice(root)).toBe(false);
    expect(card.title).toBe('Checks still fail after 2 fixes');
    expect(card.body).toContain('typecheck');
    expect(card.body).toContain('build');
    expect(card.body).toContain('https://github.com/acme/widgets/actions/runs/1/job/81');
    expect(card.body).not.toContain('preview');
    expect(card.body).toContain('https://github.com/acme/widgets/actions/runs/1/job/77');
    expect(card.body).toContain('2 fixes');
    expect(card.options.map((o) => o.label)).toEqual([
      'Spend More Attempts',
      'Change the Task',
      'Drop It',
    ]);

    await round(w);
    expect(outOfMovesCards()).toHaveLength(1);
  });

  it('raises no out-of-moves card when the checks pass inside the 30 minutes', async () => {
    const { batch: root } = await shipped(h);
    const w = watcher();
    const stop = await stoppedAtLimit(root, w);
    expect(h.cards().filter((c) => c.title.includes('CI'))).toEqual([]);

    h.gh.setRequiredChecks(root.prUrl ?? '', {
      state: 'passing',
      failing: [],
      pending: [],
      cancelled: [],
    });
    await roundAt(w, stop, 10);
    expect(getBatch(h.store.db, root.id).ciStopped).toBeNull();
    expect(hasPendingNotice(root)).toBe(false);

    await roundAt(w, stop, 30);
    expect(outOfMovesCards()).toEqual([]);
  });

  it('stops when a fix changed nothing, and starts no more however many rounds pass', async () => {
    const { batch: root } = await shipped(h);
    h.gh.setJobLog('77', { kind: 'ready', log: 'boom\n' });
    const w = watcher();
    await failsAfterRerun(w, root.prUrl ?? '', () => begin(w), job('build', '76'), job('build'));
    await finishFix(h.only(fixBatches(root)));

    await round(w);
    await round(w);
    await round(w);

    expect(fixBatches(root)).toHaveLength(1);
    expect(getBatch(h.store.db, root.id).ciStopped).toBe('no_change');
    expect(alphaStatus()).toBe(BoardStatus.Blocked);
    // The rounds took minutes, not the 30 the card waits.
    expect(h.cards().filter((c) => c.title.includes('CI'))).toEqual([]);
    expect(hasPendingNotice(root)).toBe(true);
  });

  // Value: protects=a pull request red only for a merge of the base that has since been fixed goes
  // green without the builder; fails_when=a fix that changed nothing stops the pull request at once,
  // though its branch lacks the base; why_new=escaped bug (#1745 stayed red until the builder pressed
  // Update branch); no_claim=GitHub's own run on the merged head
  it('brings the base in after a fix that changed nothing, and stops only if the checks still fail', async () => {
    const { batch: root } = await shipped(h);
    const prUrl = root.prUrl ?? '';
    h.gh.setJobLog('77', { kind: 'ready', log: 'boom\n' });
    h.gh.setJobLog('78', { kind: 'ready', log: 'boom\n' });
    h.gh.behindBy.set(prUrl, 3);
    const w = watcher(true);
    await failsAfterRerun(w, prUrl, () => begin(w), job('build', '76'), job('build'));
    await finishFix(h.only(fixBatches(root)));

    await round(w);

    // Not stopped: the base is asked for and the watch waits for the head that comes of it.
    expect(broughtIn).toEqual([root.id]);
    expect(getBatch(h.store.db, root.id).ciStopped).toBeNull();
    expect(hasPendingNotice(root)).toBe(false);

    // The merge is pushed and the checks still fail on it: the one stop, saying the base was in.
    pushedHead(root, 'merge main');
    await failsAfterRerun(w, prUrl, () => round(w), job('build'), job('build', '78'));
    expect(broughtIn).toEqual([root.id]);
    expect(fixBatches(root)).toHaveLength(1);
    expect(getBatch(h.store.db, root.id).ciStopped).toBe('no_change');
    const stop = clock.now().getTime();
    await roundAt(w, stop, 30);
    expect(h.only(outOfMovesCards()).body).toContain('merged main into the branch');
  });

  it('stops at once when the branch already holds the base', async () => {
    const { batch: root } = await shipped(h);
    h.gh.setJobLog('77', { kind: 'ready', log: 'boom\n' });
    h.gh.behindBy.set(root.prUrl ?? '', 0);
    const w = watcher(true);
    await failsAfterRerun(w, root.prUrl ?? '', () => begin(w), job('build', '76'), job('build'));
    await finishFix(h.only(fixBatches(root)));

    await round(w);

    expect(broughtIn).toEqual([]);
    expect(getBatch(h.store.db, root.id).ciStopped).toBe('no_change');
  });

  it('fixes the same head again once the builder spends more attempts', async () => {
    const { batch: root } = await shipped(h);
    h.gh.setJobLog('77', { kind: 'ready', log: 'boom\n' });
    const w = watcher();
    await failsAfterRerun(w, root.prUrl ?? '', () => begin(w), job('build', '76'), job('build'));
    const first = h.only(fixBatches(root));
    await finishFix(first);
    await round(w);
    const stop = clock.now().getTime();
    await roundAt(w, stop, 30);

    createCiStopAnswers(h.ctx)(h.only(outOfMovesCards()), { choice: 'Spend More Attempts' });
    await new Promise((resolve) => setImmediate(resolve));
    await round(w);

    const fixes = fixBatches(root);
    expect(fixes).toHaveLength(2);
    expect(fixes.find((b) => b.id !== first.id)?.ciFixHead).toBe(first.ciFixHead);
    expect(getBatch(h.store.db, root.id).ciStopped).toBeNull();
  });
});

describe('the stop card’s Retry', () => {
  it('reruns the failed jobs of each failing Actions run on GitHub, once per run', async () => {
    const { batch: root } = await shipped(h);
    // Stopped for want of a log (no job id), with runs GitHub can still rerun.
    const run = (name: string, runId: string): RequiredCheckJobDto => ({
      ...job(name, null),
      runId,
    });
    fails(
      root.prUrl ?? '',
      run('build', '1'),
      run('lint', '2'),
      run('test', '1'),
      job('ci/x', null),
    );
    await begin(watcher());
    const card = h.only(stopCards());

    createCiStopAnswers(h.ctx)(card, { choice: 'Retry' });
    await h.jobs.idle();
    await new Promise((resolve) => setImmediate(resolve));

    expect(h.gh.reruns).toEqual(['1', '2']);
  });
});

describe('clearing a stop', () => {
  async function stopped(): Promise<{ root: BatchDto; w: PrWatch }> {
    const { batch: root } = await shipped(h);
    fails(root.prUrl ?? '', job('ci/circle', null));
    const w = watcher();
    await begin(w);
    expect(getBatch(h.store.db, root.id).ciStopped).toBe('no_log');
    expect(h.only(stopCards()).state).toBe('OPEN');
    return { root, w };
  }

  it.each([['passing', { state: 'passing', failing: [], pending: [], cancelled: [] }]] as const)(
    'clears the stop and the card, and returns the task to In review, when the checks are %s',
    async (_name, required) => {
      const { root, w } = await stopped();
      h.gh.setRequiredChecks(root.prUrl ?? '', {
        ...required,
        failing: [...required.failing],
        pending: [...required.pending],
        cancelled: [...required.cancelled],
      });

      await round(w);

      expect(getBatch(h.store.db, root.id).ciStopped).toBeNull();
      expect(stopCards()).toEqual([]);
      expect(alphaStatus()).toBe(BoardStatus.InReview);
    },
  );
});

describe('a pull request that merges or closes while a fix runs', () => {
  async function fixing(): Promise<{ root: BatchDto; fix: BatchDto; w: PrWatch }> {
    const { batch: root } = await shipped(h);
    h.gh.setJobLog('77', { kind: 'ready', log: 'boom\n' });
    const w = watcher();
    await failsAfterRerun(w, root.prUrl ?? '', () => begin(w), job('build', '76'), job('build'));
    const fix = h.only(fixBatches(root));
    const ws = h.only(listWorkstreams(h.store.db, { batchId: fix.id }));
    h.running.add(ws.id);
    return { root, fix, w };
  }

  it.each(['MERGED', 'CLOSED'] as const)(
    'stops the session and abandons the batch when the pull request is %s',
    async (state) => {
      const { root, fix, w } = await fixing();
      const ws = h.only(listWorkstreams(h.store.db, { batchId: fix.id }));
      h.gh.setState(root.prUrl ?? '', state);

      await round(w);

      expect(cancelled).toEqual([ws.id]);
      expect(getBatch(h.store.db, fix.id).state).toBe('ABANDONED');
      expect(h.only(listWorkstreams(h.store.db, { batchId: fix.id })).state).toBe('CANCELLED');
    },
  );

  it('ends a failed fix batch too', async () => {
    const { root, fix, w } = await fixing();
    const ws = h.only(listWorkstreams(h.store.db, { batchId: fix.id }));
    h.running.delete(ws.id);
    h.settle(ws.id, 'FAILED');
    h.gh.setState(root.prUrl ?? '', 'MERGED');

    await round(w);

    expect(getBatch(h.store.db, fix.id).state).toBe('ABANDONED');
  });

  it('leaves the fix alone while the pull request is open', async () => {
    const { fix, w } = await fixing();

    await round(w);
    await round(w);

    expect(cancelled).toEqual([]);
    expect(getBatch(h.store.db, fix.id).state).toBe('OPEN');
  });

  it('ends the fix in a later round when gh failed in the round that read the merge', async () => {
    const { root, fix, w } = await fixing();
    const failing = new GhError('failed', 'boom');
    h.gh.setState(root.prUrl ?? '', 'MERGED');
    // Recorded, but the fix could not be ended: the abandon fails once.
    let first = true;
    const stubborn = createPrWatch({
      ctx: h.ctx,
      clock,
      intervalMs: INTERVAL,
      ciFix: true,
      endFixes: {
        cancel: (id) => {
          h.running.delete(id);
          h.settle(id, 'CANCELLED');
          return Promise.resolve();
        },
        abandon: (id) => {
          if (first) {
            first = false;
            throw failing;
          }
          return h.shipper.abandon(id);
        },
      },
    });
    watches.push(stubborn);
    await w.stop();

    await begin(stubborn);
    expect(getBatch(h.store.db, fix.id).state).toBe('OPEN');
    expect(getBatch(h.store.db, root.id).pr?.state).toBe('merged');

    await round(stubborn);

    expect(getBatch(h.store.db, fix.id).state).toBe('ABANDONED');
  });
});

describe('an answer the daemon stopped during', () => {
  /** A call to GitHub that never returns, as one in flight when the daemon exits. */
  const unanswered = () => new Promise<never>(() => undefined);

  it('finishes the rerun and lifts the stop at the next start', async () => {
    const { batch: root } = await shipped(h);
    fails(root.prUrl ?? '', { ...job('build', null), runId: '1' });
    await begin(watcher());
    vi.spyOn(h.gh, 'rerunFailed').mockImplementationOnce(unanswered);
    createCiStopAnswers(h.ctx)(h.only(stopCards()), { choice: 'Retry' });
    expect(getBatch(h.store.db, root.id).ciStopped).not.toBeNull();

    resumeCiStopAnswers(h.ctx);
    await new Promise((resolve) => setImmediate(resolve));

    expect(h.gh.reruns).toEqual(['1']);
    expect(getBatch(h.store.db, root.id).ciStopped).toBeNull();
    // Finished once: another start finds nothing to do.
    resumeCiStopAnswers(h.ctx);
    await new Promise((resolve) => setImmediate(resolve));
    expect(h.gh.reruns).toEqual(['1']);
  });

  it('forgets the rerun once the watch lifts the stop first', async () => {
    const { batch: root } = await shipped(h);
    fails(root.prUrl ?? '', { ...job('build', null), runId: '1' });
    const w = watcher();
    await begin(w);
    vi.spyOn(h.gh, 'rerunFailed').mockImplementationOnce(unanswered);
    createCiStopAnswers(h.ctx)(h.only(stopCards()), { choice: 'Retry' });

    h.gh.setRequiredChecks(root.prUrl ?? '', {
      state: 'passing',
      failing: [],
      pending: [],
      cancelled: [],
    });
    await round(w);

    expect(getBatch(h.store.db, root.id).ciStopped).toBeNull();
    // Still pending, a later stop of this pull request would be rerun at a start with no answer.
    expect(readCiOutOfMoves(h.store.db, root.id).rerunPending).toBe(false);
  });

  it('closes the pull request Drop It was closing at the next start', async () => {
    const { batch: root } = await shipped(h);
    const w = watcher();
    const stop = await stoppedAtLimit(root, w);
    await roundAt(w, stop, 30);
    vi.spyOn(h.gh, 'closePullRequest').mockImplementationOnce(unanswered);
    createCiStopAnswers(h.ctx)(h.only(outOfMovesCards()), { choice: 'Drop It' });
    expect(h.gh.closed).toEqual([]);

    resumeCiStopAnswers(h.ctx);
    await new Promise((resolve) => setImmediate(resolve));

    expect(h.gh.closed).toEqual([root.prUrl]);
  });
});
