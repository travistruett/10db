import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BuilderOwns, Urgency } from '@10db/contracts';
import { getBatch, listBatches, listWorkstreams } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import {
  BY_ANSWER,
  CardTier,
  createInboxService,
  decidedByBuilder,
  type InboxService,
} from '../inbox';
import { raise } from './context';
import { closeStartRefusalsUnderTitleKeys, createStartCardAnswers, StartChoice } from './index';

let h: DeliveryHarness;
let inbox: InboxService;
beforeEach(() => {
  h = createDeliveryHarness({}, { trigger: false });
  inbox = createInboxService({
    state: h.state,
    onParkedAnswer: () => undefined,
    onFlagAnswer: createStartCardAnswers({
      state: h.state,
      starter: h.starter,
      startTask: (id) => h.starter.startTask(id),
    }),
  });
});
afterEach(() => {
  h.close();
});

/** Refuses a start of `title`'s tasks because the checkout is dirty; returns the card. */
async function refusedStart(...titles: string[]) {
  const tasks = titles.map((t, i) => h.addTask(t, { areas: [i === 0 ? 'api' : 'ui'] }));
  writeFileSync(join(h.repo, 'scratch.txt'), 'uncommitted\n');
  h.starter.startBatch(h.project.id, { title: 'Greetings', taskIds: tasks.map((t) => t.id) });
  await h.jobs.idle();
  return { tasks, card: h.only(h.cards()) };
}

describe('the answers of a refused start', () => {
  it('starts the same tasks again on Retry start, closing the card', async () => {
    const { tasks, card } = await refusedStart('Alpha', 'Beta');
    unlinkSync(join(h.repo, 'scratch.txt'));
    inbox.answer(card.id, { choice: StartChoice.Retry });
    await h.jobs.idle();
    const batch = h.only(listBatches(h.store.db));
    // The card kept the builder's title, so the retried batch (and its pull request) still has it.
    expect(batch).toMatchObject({ title: 'Greetings', state: 'OPEN' });
    expect(
      listWorkstreams(h.store.db, { batchId: batch.id })
        .map((w) => w.taskId)
        .sort(),
    ).toEqual(tasks.map((t) => t.id).sort());
    expect(h.cards()).toEqual([]);
  });

  it('retries a refused join with the batch it named', async () => {
    const first = h.addTask('First', { areas: ['api'] });
    const batch = h.only(
      h.starter.startBatch(h.project.id, { title: 'Greetings', taskIds: [first.id] }),
    );
    await h.jobs.idle();
    const fix = h.addTask('Fix', { areas: ['api'] });
    h.git$('switch', '-q', '-c', 'elsewhere');
    h.starter.startBatch(h.project.id, {
      title: 'Greetings',
      taskIds: [fix.id],
      batchId: batch.id,
    });
    await h.jobs.idle();
    const card = h.only(h.cards());
    expect(card.options.map((o) => o.label)).toEqual([StartChoice.Retry, StartChoice.Cancel]);
    h.git$('switch', '-q', getBatch(h.store.db, batch.id).branch ?? '');
    inbox.answer(card.id, { choice: StartChoice.Retry });
    await h.jobs.idle();
    expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.taskId)).toContain(
      fix.id,
    );
    expect(h.cards()).toEqual([]);
  });
});

// Value: protects=a refused-start card raised under an older key (one that ended in its title) is closed once at
// start, while a card under a cause name stays, so a repeat folds into one card; fails_when=the old card is left
// open beside the new one or a current card is closed; why_new=start refusals keep the builder's tasks from
// delivery (core: the key is what folds and closes them); no_claim=what text the card shows.
describe('the refusals an earlier daemon raised under a title key', () => {
  it('are closed once, and a card under a cause name is kept', async () => {
    const { tasks, card } = await refusedStart('Alpha');
    const ids = tasks.map((t) => t.id).join(',');
    raise(inbox, h.project.id, {
      title: 'Not started: your checkout has uncommitted changes',
      body: 'Older words',
      foldKey: `start-refused:${ids}:Not started: your checkout has uncommitted changes`,
      tier: CardTier.Ask,
      urgency: Urgency.Normal,
      closesWhen: BY_ANSWER,
      decision: decidedByBuilder(BuilderOwns.YourHands),
    });
    expect(h.cards()).toHaveLength(2);
    expect(closeStartRefusalsUnderTitleKeys(h.store.db, inbox)).toBe(1);
    expect(h.only(h.cards()).id).toBe(card.id);
  });
});

// Value: protects=Retry start on a refused separate copy's card in a project that commits directly;
// fails_when=it asks for a batch start, which such a project never takes; why_new=escaped bug in delivery;
// no_claim=a task that no longer fits a copy, which the Board's Start moves to the folder.
describe('a refused separate copy in a project that commits directly', () => {
  it('starts the task again on Retry start', async () => {
    h.close();
    h = createDeliveryHarness(
      { delivery: 'local', localCopies: true, defaultRigor: 'standard' },
      { trigger: false },
    );
    const own = createInboxService({
      state: h.state,
      onParkedAnswer: () => undefined,
      onFlagAnswer: createStartCardAnswers({
        state: h.state,
        starter: h.starter,
        startTask: (id) => h.starter.startTask(id),
      }),
    });
    const task = h.addTask('Alpha', { workspaceMode: 'worktree' });
    raise(own, h.project.id, {
      title: 'Task not started: the copy could not be made',
      body: 'The install failed',
      foldKey: 'start-refused:copy',
      tier: CardTier.Ask,
      urgency: Urgency.Normal,
      closesWhen: BY_ANSWER,
      decision: decidedByBuilder(BuilderOwns.YourHands),
      options: [{ label: StartChoice.Retry, description: 'Start it again' }],
      detail: { taskIds: [task.id], startRefused: { title: 'Alpha' } },
    });
    own.answer(h.only(h.cards()).id, { choice: StartChoice.Retry });
    await h.jobs.idle();
    expect(listBatches(h.store.db).map((b) => b.state)).toEqual(['OPEN']);
    expect(h.cards()).toEqual([]);
  });
});
