import {
  AcceptanceChoice,
  Answerer,
  InboxState,
  type AcceptanceDetail,
  type InboxItemId,
} from '@10db/contracts';
import { createTestStore, getTask, pageActivity, updateInboxItem, type Store } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService, type InboxService } from '../inbox';
import {
  acceptedCriteria,
  applyAcceptanceAnswer,
  noteDeferredCriteria,
  raiseAcceptanceCard,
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
    },
  });
});
afterEach(() => {
  close();
});

const unproven = (criterion: string): AcceptanceDetail => ({
  criteria: [{ criterion, verdict: 'not_met', note: 'read as not met' }],
  unasked: null,
  sentBack: false,
  reviewFollows: false,
  tryIt: false,
});

function raise(criterion: string) {
  const ws = seedWorkstream(base);
  const raised = state.write((ctx) =>
    raiseAcceptanceCard(ctx, {
      workstreamId: ws.workstream.id,
      projectId: ws.project.id,
      taskTitle: ws.task.title,
      detail: unproven(criterion),
      reviewFollows: false,
      evalLines: [],
      commits: 1,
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

  it('is raised for nothing a lane cannot prove before the merge, and not at all for a run with no commits', () => {
    const ws = seedWorkstream(base);
    const detail: AcceptanceDetail = {
      criteria: [
        { criterion: 'it is green on its pull request', verdict: 'not_met', note: '' },
        {
          criterion: 'it stays under 5 s over the next ~300 CI runs',
          verdict: 'unclear',
          note: '',
        },
      ],
      unasked: null,
      sentBack: false,
      reviewFollows: false,
      tryIt: false,
    };
    const input = {
      workstreamId: ws.workstream.id,
      projectId: ws.project.id,
      taskTitle: ws.task.title,
      reviewFollows: false,
      evalLines: [],
    };
    expect(
      state.write((ctx) => raiseAcceptanceCard(ctx, { ...input, detail, commits: 1 })),
    ).toBeNull();
    const open = { ...detail, criteria: [...detail.criteria, ...unproven('it works').criteria] };
    expect(
      state.write((ctx) => raiseAcceptanceCard(ctx, { ...input, detail: open, commits: 0 })),
    ).toBeNull();
    const card = state.write((ctx) =>
      raiseAcceptanceCard(ctx, { ...input, detail: open, commits: 1 }),
    );
    expect(card?.body).toContain('it works');
    expect(card?.body).not.toContain('pull request');
    expect(card?.body).not.toContain('300 CI runs');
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
