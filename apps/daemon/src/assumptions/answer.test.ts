import {
  Answerer,
  AssumptionOutcome,
  InboxState,
  QuestionCategory,
  Urgency,
} from '@10db/contracts';
import { assumptionOfCard, createTestStore, listTasks, updateInboxItem } from '@10db/db';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService } from '../inbox';
import { settleClosedAssumptions } from './answer';
import { recordAssumption } from './record';

let close: () => void;
let state: StateStore;
let base: ReturnType<typeof createTestStore>['store'];
beforeEach(() => {
  const test = createTestStore();
  base = test.store;
  close = test.close;
  state = createStateStore(test.store, createEventBus());
});
afterEach(() => {
  close();
});

it('settles an open assumption whose card is already answered, and files its change once', () => {
  const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  const ws = seedWorkstream(base);
  const card = state.write((ctx) => {
    const raised = inbox.raiseQuestion(ctx, {
      workstreamId: ws.workstream.id,
      projectId: ws.project.id,
      sessionId: 'S1' as never,
      kind: 'question',
      title: 'Which store?',
      body: 'b',
      options: [{ label: 'SQLite' }, { label: 'Postgres' }] as never,
      recommendation: 'SQLite',
      category: QuestionCategory.Engineering,
      urgency: Urgency.Normal,
      detail: null,
      signal: new AbortController().signal,
      noPark: true,
    });
    recordAssumption(ctx, {
      projectId: ws.project.id,
      taskId: ws.task.id,
      workstreamId: ws.workstream.id,
      category: QuestionCategory.Engineering,
      topic: null,
      question: 'Which store?',
      options: ['SQLite', 'Postgres'],
      assumed: 'SQLite',
      undo: 'swap the driver',
      inboxId: raised.item.id,
    });
    updateInboxItem(ctx, raised.item.id, {
      state: InboxState.Answered,
      answer: { choice: 'Postgres', answerer: Answerer.Builder },
    });
    return raised.item;
  });
  const before = listTasks(state.db, ws.project.id).length;
  expect(state.write((ctx) => settleClosedAssumptions(ctx))).toBe(true);
  const row = assumptionOfCard(state.db, card.id);
  expect(row?.outcome).toBe(AssumptionOutcome.Overridden);
  expect(row?.changeTaskId).not.toBeNull();
  expect(listTasks(state.db, ws.project.id)).toHaveLength(before + 1);
  expect(state.write((ctx) => settleClosedAssumptions(ctx))).toBe(false);
  expect(listTasks(state.db, ws.project.id)).toHaveLength(before + 1);
});
