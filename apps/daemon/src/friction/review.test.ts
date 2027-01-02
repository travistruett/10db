import { FrictionKind, InboxState, TaskStatus, type ProjectDto } from '@10db/contracts';
import {
  createTestStore,
  iceboxColumnId,
  listInbox,
  listTasks,
  pendingFriction,
  recordFriction,
  seedProject,
  setFrictionLogOn,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { applyFrictionAnswer, reviewFriction } from './review';

let store: Store;
let close: () => void;
let state: StateStore;
let project: ProjectDto;
let asked: string[];
let reply: string;

const review = (): Promise<void> =>
  reviewFriction({
    state,
    logger: silentLogger,
    question: () => ({
      kind: 'ready',
      ask: (prompt) => {
        asked.push(prompt);
        return Promise.resolve(reply);
      },
    }),
  });
const note = (text: string): void => {
  state.write((ctx) => {
    recordFriction(ctx, { projectId: project.id, kind: FrictionKind.Note, text });
  });
};
const cards = () => listInbox(store.db, { states: [InboxState.Open], projectId: project.id });

beforeEach(() => {
  ({ store, close } = createTestStore(() => new Date('2026-12-01T03:00:00.000Z')));
  state = createStateStore(store, createEventBus());
  project = seedProject(store);
  asked = [];
  reply = 'I cannot help with that.';
});
afterEach(() => {
  close();
});

describe('the nightly review of the friction log', () => {
  it('asks nothing with an empty log or the switch off, and an unreadable reply changes nothing', async () => {
    await review();
    note('The dev server takes a minute to start');
    state.write((ctx) => {
      setFrictionLogOn(ctx, project.id, false);
    });
    await review();
    expect(asked).toEqual([]);

    state.write((ctx) => {
      setFrictionLogOn(ctx, project.id, true);
    });
    await review();
    expect(asked).toHaveLength(1);
    expect(pendingFriction(store.db, project.id, 10)).toHaveLength(1);
    expect(cards()).toEqual([]);
  });

  it('proposes in one card, and makes parked tasks only once the builder files them', async () => {
    note('The dev server takes a minute to start');
    note('The dev server takes a minute to start');
    note('Checks print too much to read');
    reply = JSON.stringify({
      proposals: [
        { title: 'Start the dev server faster', description: 'It is slow.', entries: [1, 99] },
        {
          title: 'Fetch the fixtures',
          description: 'Use https://bot:hunter2@example.com/fixtures.',
          entries: [2],
        },
      ],
    });
    await review();
    await review();

    expect(asked).toHaveLength(1);
    const [card, ...others] = cards();
    if (card === undefined) throw new Error('no card');
    expect(others).toEqual([]);
    expect(card.body).toContain('Happened 2 times, last on 2026-12-01.');
    expect(JSON.stringify(card)).not.toContain('hunter2');
    expect(listTasks(store.db, project.id)).toEqual([]);

    state.write((ctx) => {
      // Only File and Start answers the tasks to start.
      expect(
        applyFrictionAnswer(ctx, card, {
          choice: 'File to Icebox',
          note: 'Check the cache first.',
        }),
      ).toEqual([]);
    });
    const [task, ...more] = listTasks(store.db, project.id);
    expect(more).toEqual([]);
    expect(task).toMatchObject({
      title: 'Start the dev server faster',
      status: TaskStatus.Open,
      boardColumnId: iceboxColumnId(store.db, project.id),
    });
    expect(task?.description).toContain(
      "The builder's note when filing it:\nCheck the cache first.",
    );
    // One to start is not parked, since a parked task is refused a start.
    const started = state.write((ctx) =>
      applyFrictionAnswer(ctx, card, { choice: 'File and Start' }),
    );
    expect(listTasks(store.db, project.id).find((t) => t.id === started[0])).toMatchObject({
      title: 'Start the dev server faster',
      boardColumnId: null,
    });
    // Filed and not yet done: a repeat counts up without going back to the review.
    note('The dev server takes a minute to start');
    expect(pendingFriction(store.db, project.id, 10)).toEqual([]);
  });
});
