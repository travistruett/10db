import {
  CopyWait,
  CardType,
  EventType,
  isCardType,
  QueueWaitKind,
  TaskStatus,
  WorkstreamState,
  type InboxItemDto,
  type InboxOption,
  type QueueWait,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  addPrerequisite,
  createTestStore,
  dropDependency,
  getBatch,
  getTask,
  insertBatch,
  insertTask,
  insertWorkstream,
  listEventsAfter,
  listInbox,
  patchBatch,
  seedProject,
  setTaskStatus,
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
  const open = (keep: (c: InboxItemDto) => boolean) =>
    listInbox(store.db, { states: ['OPEN'] }).filter(keep);
  return {
    batch,
    sweep,
    stuck: () => open((c) => /stuck|taking too long/.test(c.title)),
    waitCards: () => open((c) => c.title.startsWith('Shipping waits: ')),
  };
}

/** A failed task with its failure card, a task queued behind it, and a sweep that sees the wait. */
function behindFailedTask(own: readonly InboxOption[] = []) {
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
      { body: 'The run failed.', options: own },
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
  const failure = () => open().find((c) => isCardType(c, CardType.TaskFailed));
  const notices = () =>
    listEventsAfter(store.db, 0, 10_000).filter((e) => e.type === EventType.NoticePosted).length;
  return { failed, waiting, sweep, open, failure, notices };
}

describe('a task queued behind a failed one', () => {
  it("is listed on the failure card once, and on its prerequisite's own card once that card is gone", () => {
    const { failed, sweep, open, failure, notices } = behindFailedTask();
    sweep.sweep();
    expect(open().filter((c) => /stuck|taking too long/.test(c.title))).toEqual([]);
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
      dropDependency: () => undefined,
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
    expect(open().filter((c) => /stuck|taking too long/.test(c.title))).toEqual([]);
    expect(
      open().filter((c) => c.title === '1 task is waiting on a task that failed'),
    ).toHaveLength(1);
  });

  it('offers one Retry when the failure card has its own', () => {
    const { sweep, failure } = behindFailedTask([
      { label: 'Retry', description: 'Run the failed task again' },
    ]);
    sweep.sweep();
    expect(failure()?.options.map((o) => o.label)).toEqual([
      'Retry',
      'Drop Dependency',
      'Cancel Waiting Tasks',
    ]);
  });
});

describe('a cycle of waits through a batch', () => {
  it("raises one card that can take out the step that closes it: that edge, or that task's run", () => {
    const project = seedProject(store, { delivery: 'pull_request', workspaceMode: 'worktree' });
    const task = (title: string, dependsOn: TaskId[] = []) =>
      state.write((ctx) =>
        insertTask(ctx, project.id, {
          title,
          acceptanceCriteria: ['it works'],
          areas: ['api'],
          dependsOn,
        }),
      ).id;
    const queue = (taskId: TaskId, title: string) =>
      state.write((ctx) => {
        const batch = insertBatch(ctx, {
          projectId: project.id,
          title,
          baseBranch: 'main',
          worktreePath: `/nonexistent/${title}`,
        });
        transitionBatch(ctx, batch.id, { to: 'OPEN' });
        const run = insertWorkstream(ctx, taskId, {
          batchId: batch.id,
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
        return { run: run.id, batchId: batch.id };
      });
    const built = task('Build the api');
    const docs = task('Write the docs');
    const client = task('Use the api', [built]);
    const other = task('Ship the client', [client]);
    const done = queue(built, 'shared');
    const blocker = state.write((ctx) => {
      const { Starting, Running, Verifying, Done } = WorkstreamState;
      for (const to of [Starting, Running, Verifying, Done])
        transitionWorkstream(ctx, done.run, { to, fence: null });
      setTaskStatus(ctx, built, TaskStatus.Done);
      return insertWorkstream(ctx, docs, {
        batchId: done.batchId,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }).id;
    });
    const waiting = queue(client, 'own').run;
    state.write((ctx) => addPrerequisite(ctx, docs, client));

    const since = clock.now().toISOString();
    const wait = (endless: boolean): QueueWait => ({
      kind: QueueWaitKind.Dependency,
      line: 'for its turn',
      endless,
      since,
      on: null,
    });
    const sweep = createStallSweep({
      state,
      inbox,
      waits: { get: (id) => wait(id === waiting) },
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
    sweep.sweep();
    const statuses = createStatusSweep({ state, clock, logger: silentLogger });
    statuses.start();
    clock.advance(STATUS_ESCALATES_AFTER_MS + 60_000);
    statuses.stop();

    const cards = listInbox(store.db, { states: ['OPEN'] });
    expect(cards.map((c) => c.options.map((o) => o.label))).toEqual([
      [
        'Keep Waiting',
        'Cancel Waiting Tasks',
        'Abandon Batch',
        'Drop Dependency',
        'Cancel Blocking Run',
      ],
    ]);
    const [card] = cards;
    if (card === undefined) throw new Error('no Stuck card was raised');
    const cancelled: WorkstreamId[] = [];
    const answer = createStallCardAnswers({
      state,
      cancel: (id) => Promise.resolve(void cancelled.push(id)),
      retry: () => undefined,
      dropPrerequisite: () => undefined,
      dropDependency: (taskId, dependsOnId) => {
        state.write((ctx) => {
          dropDependency(ctx, taskId, dependsOnId);
        });
      },
      startPrerequisite: () => undefined,
      abandon: () => undefined,
      log: silentLogger,
    });
    answer(card, { choice: 'Cancel Blocking Run' });
    expect(cancelled).toEqual([blocker]);
    answer(card, { choice: 'Drop Dependency' });
    expect([docs, client, other].map((id) => getTask(store.db, id).dependsOn)).toEqual([
      [],
      [built],
      [client],
    ]);

    // Keep Waiting holds the batch's members in its one quiet period, not one card each.
    answer(card, { choice: 'Keep Waiting' });
    inbox.resolve(card.id, 'Keep Waiting');
    sweep.sweep();
    expect(listInbox(store.db, { states: ['OPEN'] })).toEqual([]);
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
      dropDependency: () => undefined,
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
