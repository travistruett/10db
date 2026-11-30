import { CopyWait } from '@10db/contracts';
import {
  createTestStore,
  getBatch,
  insertBatch,
  listInbox,
  patchBatch,
  seedProject,
  transitionBatch,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { raiseWaitCard } from '../delivery';
import { createEventBus, createStateStore, type StateStore } from '../events';
import {
  createInboxService,
  createStatusSweep,
  STATUS_ESCALATES_AFTER_MS,
  STATUS_SWEEP_MS,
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
    clock.advance(STATUS_ESCALATES_AFTER_MS + STATUS_SWEEP_MS);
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
