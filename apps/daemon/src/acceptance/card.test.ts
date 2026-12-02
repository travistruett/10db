import {
  AcceptanceChoice,
  Answerer,
  BuilderOwns,
  InboxState,
  builderOwnsOf,
  type AcceptanceCriterionResult,
  type InboxItemId,
} from '@10db/contracts';
import {
  createTestStore,
  getTask,
  listInbox,
  pageActivity,
  updateInboxItem,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService, type InboxService } from '../inbox';
import {
  acceptedCriteria,
  applyAcceptanceAnswer,
  noteDeferredCriteria,
  noteFindingsFollowUp,
  PRODUCT_CALL_OPTIONS,
  raiseProductCallCard,
} from './card';

let close: () => void;
let base: Store;
let state: StateStore;
let inbox: InboxService;

beforeEach(() => {
  const test = createTestStore();
  base = test.store;
  close = test.close;
  state = createStateStore(test.store, createEventBus());
  inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onAcceptanceAnswer: (ctx, item, answer) => {
      applyAcceptanceAnswer(ctx, item, answer);
      return undefined;
    },
  });
});
afterEach(() => {
  close();
});

const productCall = (criterion: string): AcceptanceCriterionResult => ({
  criterion,
  verdict: 'unclear',
  note: 'read as unclear',
  standing: 'product_call',
});

function raise(criterion: string) {
  const ws = seedWorkstream(base);
  const raised = state.write((ctx) =>
    raiseProductCallCard(ctx, {
      workstreamId: ws.workstream.id,
      projectId: ws.project.id,
      taskTitle: ws.task.title,
      calls: [productCall(criterion)],
    }),
  );
  if (raised === null) throw new Error('no card was raised');
  return { ws, card: raised };
}

describe('an acceptance card', () => {
  it('is answered Accept or Drop only by the builder, and only the builder accepts a criterion', () => {
    const { ws, card } = raise('it works');
    expect(card.recommendation).toBeNull();
    expect(card.options.map((o) => o.label)).toEqual([
      AcceptanceChoice.Accept,
      AcceptanceChoice.Drop,
      AcceptanceChoice.SendBack,
    ]);
    for (const answerer of [Answerer.Agent, Answerer.Rule, Answerer.Stakeholder]) {
      expect(() => inbox.answer(card.id, { choice: AcceptanceChoice.Accept }, answerer)).toThrow(
        /Only the builder/,
      );
    }
    expect(() => inbox.answer(card.id, { choice: AcceptanceChoice.Drop }, Answerer.Agent)).toThrow(
      /Only the builder/,
    );
    expect(acceptedCriteria(state.db, ws.workstream.id).size).toBe(0);

    inbox.answer(card.id, { choice: AcceptanceChoice.Accept }, Answerer.Builder);
    expect([...acceptedCriteria(state.db, ws.workstream.id)]).toEqual(['it works']);
  });

  it('counts no answer an agent recorded, even one that got past the service', () => {
    const { ws, card } = raise('it works');
    const answerAs = (id: InboxItemId, answerer: Answerer) =>
      state.write((ctx) =>
        updateInboxItem(ctx, id, {
          state: InboxState.Resolved,
          answer: { choice: AcceptanceChoice.Accept, answerer },
        }),
      );
    answerAs(card.id, Answerer.Agent);
    expect(acceptedCriteria(state.db, ws.workstream.id).size).toBe(0);
  });

  it('raises a card only for a product call, and notes an unprovable check', () => {
    const ws = seedWorkstream(base);
    const input = {
      workstreamId: ws.workstream.id,
      projectId: ws.project.id,
      taskTitle: ws.task.title,
    };
    // An unproven or unprovable criterion is no call: the card is for the builder's product calls alone.
    expect(state.write((ctx) => raiseProductCallCard(ctx, { ...input, calls: [] }))).toBeNull();
    const unprovable: AcceptanceCriterionResult = {
      criterion: 'the build is no flakier than it was',
      verdict: 'unclear',
      note: '',
      standing: 'unprovable',
    };
    state.write((ctx) => {
      noteDeferredCriteria(ctx, {
        projectId: ws.project.id,
        taskId: ws.task.id,
        taskTitle: ws.task.title,
        results: [unprovable, { criterion: 'it works', verdict: 'not_met', note: '' }],
      });
    });
    expect(listInbox(state.db, { states: [InboxState.Open] })).toEqual([]);
    const rows = pageActivity(state.db, { task: ws.task.id, pageSize: 50 }).rows;
    expect(rows.map((r) => r.line)).toEqual([
      'Recorded as unproven: the build is no flakier than it was',
    ]);

    const card = state.write((ctx) =>
      raiseProductCallCard(ctx, { ...input, calls: [productCall('the copy reads right')] }),
    );
    if (card === null) throw new Error('no card was raised');
    expect(card.title).toBe(`Your call: ${ws.task.title}`);
    expect(card.body).toContain('the copy reads right');
    expect(card.category).toBe('product');
    expect(builderOwnsOf(card)).toBe(BuilderOwns.ProductAndTaste);
    // A second pass updates the one live card.
    state.write((ctx) =>
      raiseProductCallCard(ctx, { ...input, calls: [productCall('another call')] }),
    );
    const open = listInbox(state.db, { states: [InboxState.Open] });
    expect(open).toHaveLength(1);
    expect(open[0]?.body).toContain('another call');
  });

  it('leaves a product call exactly as the builder was asked when review findings are filed', () => {
    const { ws, card } = raise('the copy reads right');
    expect(card.options).toEqual(PRODUCT_CALL_OPTIONS);
    state.write((ctx) => {
      noteFindingsFollowUp(ctx, ws.workstream.id, { title: 'Fix the review findings' });
    });
    const after = listInbox(state.db, { states: [InboxState.Open] });
    expect(after).toEqual([card]);
  });

  it('notes a criterion left to later as a dated reminder on the task, and asks nothing', () => {
    const ws = seedWorkstream(base);
    const later = 'it stays under 5 s over the next ~300 CI runs';
    state.write((ctx) => {
      noteDeferredCriteria(ctx, {
        projectId: ws.project.id,
        taskId: ws.task.id,
        taskTitle: ws.task.title,
        results: [
          { criterion: later, verdict: 'unclear', note: '' },
          { criterion: 'it works', verdict: 'not_met', note: '' },
        ],
      });
    });
    const rows = pageActivity(state.db, { task: ws.task.id, pageSize: 50 }).rows;
    expect(rows.map((r) => r.line)).toEqual([
      expect.stringMatching(/^Check later \(noted \d{4}-\d{2}-\d{2}\): it stays under 5 s/),
    ]);
  });

  it('drops the criteria from the task when the builder answers Drop', () => {
    const { ws, card } = raise('it works');
    inbox.answer(card.id, { choice: AcceptanceChoice.Drop }, Answerer.Builder);
    expect(getTask(state.db, ws.task.id).acceptanceCriteria).toEqual([]);
  });
});
