import {
  CopyWait,
  EventType,
  QueueWaitKind,
  WorkstreamState,
  type QueueWait,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  createTestStore,
  getBatch,
  insertBatch,
  insertTask,
  insertWorkstream,
  listEventsAfter,
  listInbox,
  patchBatch,
  seedProject,
  transitionBatch,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { raiseWaitCard, withdrawWaitCards } from '../delivery';
import { createEventBus, createStateStore, type StateStore } from '../events';
import {
  createInboxService,
  createStatusSweep,
  flagFailedRun,
  STATUS_ESCALATES_AFTER_MS,
  withdrawFailedCard,
  type InboxService,
} from '../inbox';
import { silentLogger } from '../log';
import { createStallCardAnswers, stallCardOf } from './card';
import { createStallSweep } from './sweep';
import { STALL } from './thresholds';

let store: Store;
let close: () => void;
let state: StateStore;
let inbox: InboxService;
let clock: ManualClock;

beforeEach(() => {
  clock = new ManualClock(new Date(2026, 9, 20, 12));
  ({ store, close } = createTestStore(() => clock.now()));
  state = createStateStore(store, createEventBus());
  inbox = createInboxService({ state, onParkedAnswer: () => undefined });
});
afterEach(() => {
  close();
});

/** A copy batch that has been shipping since the clock's start, and a sweep over it. */
function shippingBatch() {
  const project = seedProject(store);
  const batch = state.write((ctx) => {
    const b = insertBatch(ctx, {
      projectId: project.id,
      title: 'Ampsio copy 8',
      baseBranch: 'main',
    });
    transitionBatch(ctx, b.id, { to: 'OPEN' });
    patchBatch(ctx, b.id, { branch: '10db/ampsio-0a1b2c3d', baseSha: 'a'.repeat(40) });
    transitionBatch(ctx, b.id, { to: 'SHIPPING' });
    return b;
  });
  const sweep = createStallSweep({
    state,
    inbox,
    waits: { get: () => undefined },
    held: () => false,
    dataDir: '/nonexistent',
    gateTimeoutFloorMs: 30 * 60_000,
    clock,
    logger: silentLogger,
    restart: () => Promise.resolve('not_active' as const),
    isRestarting: () => false,
    isRunning: () => true,
    maxRecoveryAttempts: 3,
  });
  const open = (prefix: string) =>
    listInbox(store.db, { states: ['OPEN'] }).filter((c) => c.title.startsWith(prefix));
  return { batch, sweep, stuck: () => open('Stuck:'), waitCards: () => open('"') };
}

/** A failed task with its failure card, a task queued behind it, and a sweep that sees the wait. */
function behindFailedTask() {
  const project = seedProject(store);
  const make = (title: string, dependsOn: TaskId[] = []) =>
    state.write((ctx) => {
      const task = insertTask(ctx, project.id, {
        title,
        acceptanceCriteria: ['it works'],
        areas: ['api'],
        dependsOn,
        rigor: null,
        kinds: [],
      });
      const run = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      return { task, run };
    });
  const failed = make('Build the api');
  const waiting = make('Use the api', [failed.task.id]);
  state.write((ctx) => {
    transitionWorkstream(ctx, failed.run.id, { to: WorkstreamState.Starting, fence: null });
    transitionWorkstream(ctx, failed.run.id, { to: WorkstreamState.Running, fence: null });
    transitionWorkstream(ctx, failed.run.id, { to: WorkstreamState.Failed, fence: null });
    flagFailedRun(
      ctx,
      { id: failed.run.id, taskId: failed.task.id, projectId: project.id },
      { body: 'The run failed.' },
    );
  });
  const wait: QueueWait = {
    kind: QueueWaitKind.Dependency,
    line: 'for "Build the api", which failed',
    endless: true,
    since: clock.now().toISOString(),
    on: { taskId: failed.task.id, workstreamId: failed.run.id },
  };
  const sweep = createStallSweep({
    state,
    inbox,
    waits: { get: (id) => (id === waiting.run.id ? wait : undefined) },
    held: () => false,
    dataDir: '/nonexistent',
    gateTimeoutFloorMs: 30 * 60_000,
    clock,
    logger: silentLogger,
    restart: () => Promise.resolve('not_active' as const),
    isRestarting: () => false,
    isRunning: () => true,
    maxRecoveryAttempts: 3,
  });
  const open = () => listInbox(store.db, { states: ['OPEN'] });
  const failure = () => open().find((c) => c.title.startsWith('Task failed'));
  const notices = () =>
    listEventsAfter(store.db, 0, 10_000).filter((e) => e.type === EventType.NoticePosted).length;
  return { failed, waiting, sweep, open, failure, notices };
}

describe('a task queued behind a failed one', () => {
  it("is listed on the failure card once, and on its prerequisite's own card once that card is gone", () => {
    const { failed, sweep, open, failure, notices } = behindFailedTask();
    sweep.sweep();
    expect(open().filter((c) => c.title.startsWith('Stuck:'))).toEqual([]);
    const card = failure();
    expect(card?.body).toContain('Holding up: 1 task\n- Use the api');
    expect(card?.options.map((o) => o.label)).toEqual([
      'Retry Dependency',
      'Drop Dependency',
      'Cancel Waiting Tasks',
    ]);
    const told = notices();

    sweep.sweep();
    expect(failure()?.body).toBe(card?.body);
    expect(notices()).toBe(told);

    // Retry Dependency retries the failed run, whose cards close with it.
    const retried: WorkstreamId[] = [];
    const answer = createStallCardAnswers({
      state,
      cancel: () => Promise.resolve(),
      retry: (id) => retried.push(id),
      dropPrerequisite: () => undefined,
      startPrerequisite: () => undefined,
      abandon: () => undefined,
      log: silentLogger,
    });
    if (card === undefined) throw new Error('no failure card was raised');
    answer(card, { choice: 'Retry Dependency' });
    expect(retried).toEqual([failed.run.id]);

    state.write((ctx) => {
      withdrawFailedCard(ctx, {
        id: failed.run.id,
        taskId: failed.task.id,
        projectId: failed.task.projectId,
      });
    });
    // With the failure card closed, the task has the card of its prerequisite instead of one of its own.
    sweep.sweep();
    expect(open().filter((c) => c.title.startsWith('Stuck:'))).toEqual([]);
    expect(open().filter((c) => c.title.endsWith('failed; 1 task waits on it'))).toHaveLength(1);
  });
});

describe('a shipping batch past the stall threshold', () => {
  it('raises no Stuck card beside its wait card, and withdraws one raised before the wait card', () => {
    const { batch, sweep, stuck, waitCards } = shippingBatch();
    clock.advance(STALL.batchMovingMs + 60_000);
    sweep.sweep();
    // A quiet batch is a status until its deadline, then the builder's ask.
    expect(stuck()[0]?.options).toEqual([]);
    // The status sweep turns it into the ask once its deadline has passed.
    const statuses = createStatusSweep({ state, clock, logger: silentLogger });
    statuses.start();
    clock.advance(STATUS_ESCALATES_AFTER_MS + 60_000);
    statuses.stop();
    const [first] = stuck();
    // Abandon Batch is not the only way out: one answer loses no work.
    expect(first?.options.map((o) => o.label)).toEqual(['Keep Waiting', 'Abandon Batch']);

    raiseWaitCard(inbox, getBatch(store.db, batch.id), CopyWait.EditsInTheWay, ['src/api/a.ts']);
    sweep.sweep();
    expect(stuck()).toEqual([]);
    expect(waitCards()).toHaveLength(1);
    clock.advance(STALL.batchMovingMs);
    sweep.sweep();
    expect(stuck()).toEqual([]);

    // The wait ends while the batch is still shipping: the quiet time starts over, instead of the
    // Stuck card coming straight back for the time the wait card covered.
    withdrawWaitCards({ state, inbox }, batch.projectId, batch.id);
    sweep.sweep();
    expect(stuck()).toEqual([]);
    clock.advance(STALL.batchMovingMs + 60_000);
    sweep.sweep();
    expect(stuck()).toHaveLength(1);
  });

  it('stays quiet for as long again after the builder answers Keep Waiting', () => {
    const { sweep, stuck } = shippingBatch();
    clock.advance(STALL.batchMovingMs + 60_000);
    sweep.sweep();
    const [card] = stuck();
    expect(card && stallCardOf(card)).not.toBeNull();
    const answer = createStallCardAnswers({
      state,
      cancel: () => Promise.resolve(),
      retry: () => undefined,
      dropPrerequisite: () => undefined,
      startPrerequisite: () => undefined,
      abandon: () => undefined,
      log: silentLogger,
    });
    if (card === undefined) throw new Error('no Stuck card was raised');
    answer(card, { choice: 'Keep Waiting' });
    inbox.resolve(card.id, 'Keep Waiting');
    sweep.sweep();
    expect(stuck()).toEqual([]);
    clock.advance(STALL.batchMovingMs + 60_000);
    sweep.sweep();
    expect(stuck()).toHaveLength(1);
  });
});
