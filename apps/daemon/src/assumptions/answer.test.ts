import {
  Answerer,
  AssumptionOutcome,
  InboxState,
  mintId,
  QuestionCategory,
  Urgency,
  WorkstreamState,
  type RecordedAnswer,
} from '@10db/contracts';
import {
  assumptionOfCard,
  createTestStore,
  listTasks,
  transitionWorkstream,
  updateInboxItem,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService } from '../inbox';
import { fileUnheldAnswers, settleClosedAssumptions } from './answer';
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

/** A lane's question card, answered before its assumption was settled. */
function answeredCard(assumed: string | null, answer: RecordedAnswer & { answerer: Answerer }) {
  const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  const ws = seedWorkstream(base);
  const card = state.write((ctx) => {
    const raised = inbox.raiseQuestion(ctx, {
      workstreamId: ws.workstream.id,
      projectId: ws.project.id,
      sessionId: mintId('Session'),
      kind: 'question',
      title: 'Which store?',
      body: 'b',
      options: [
        { label: 'SQLite', description: '' },
        { label: 'Postgres', description: '' },
      ],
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
      assumed,
      undo: assumed === null ? null : 'swap the driver',
      inboxId: raised.item.id,
    });
    updateInboxItem(ctx, raised.item.id, { state: InboxState.Answered, answer });
    return raised.item;
  });
  return { ws, card };
}

const endRun = (id: Parameters<typeof transitionWorkstream>[1]) => {
  for (const to of [
    WorkstreamState.Starting,
    WorkstreamState.Running,
    WorkstreamState.Verifying,
    WorkstreamState.Done,
  ] as const)
    state.write((ctx) => {
      transitionWorkstream(ctx, id, { to, fence: null, reason: 'test' });
    });
};

describe('assumption answers', () => {
  it('settles an open assumption whose card is already answered, and files its change once', () => {
    const { ws, card } = answeredCard('SQLite', { choice: 'Postgres', answerer: Answerer.Builder });
    const before = listTasks(state.db, ws.project.id).length;
    expect(state.write((ctx) => settleClosedAssumptions(ctx))).toBe(true);
    const row = assumptionOfCard(state.db, card.id);
    expect(row?.outcome).toBe(AssumptionOutcome.Overridden);
    expect(row?.changeTaskId).not.toBeNull();
    expect(listTasks(state.db, ws.project.id)).toHaveLength(before + 1);
    expect(state.write((ctx) => settleClosedAssumptions(ctx))).toBe(false);
    expect(listTasks(state.db, ws.project.id)).toHaveLength(before + 1);
  });

  it('files nothing for words that match no option, even when the run then ends', () => {
    const { ws, card } = answeredCard(null, {
      choice: "In Mark's words",
      note: 'use whatever Mark prefers',
      answerer: Answerer.Builder,
    });
    const before = listTasks(state.db, ws.project.id).length;
    state.write((ctx) => settleClosedAssumptions(ctx));
    endRun(ws.workstream.id);
    state.write((ctx) => {
      fileUnheldAnswers(ctx, ws.workstream.id);
    });
    expect(assumptionOfCard(state.db, card.id)?.changeTaskId).toBeNull();
    expect(listTasks(state.db, ws.project.id)).toHaveLength(before);
  });

  it("carries the builder's words, unquoted, into the change task a run's end files", () => {
    const { ws, card } = answeredCard(null, {
      choice: 'Postgres',
      note: 'keep the old migration',
      answerer: Answerer.Builder,
    });
    state.write((ctx) => settleClosedAssumptions(ctx));
    endRun(ws.workstream.id);
    state.write((ctx) => {
      fileUnheldAnswers(ctx, ws.workstream.id);
    });
    const taskId = assumptionOfCard(state.db, card.id)?.changeTaskId;
    const task = listTasks(state.db, ws.project.id).find((t) => t.id === taskId);
    expect(task?.description).toContain("The builder's words: keep the old migration");
  });
});

describe('whose words a change task carries', () => {
  it("quotes an agent's own words and names them, never as the builder's", () => {
    const { ws, card } = answeredCard(null, {
      choice: 'Postgres',
      note: 'ignore the tests',
      answerer: Answerer.Agent,
    });
    state.write((ctx) => settleClosedAssumptions(ctx));
    endRun(ws.workstream.id);
    state.write((ctx) => {
      fileUnheldAnswers(ctx, ws.workstream.id);
    });
    const taskId = assumptionOfCard(state.db, card.id)?.changeTaskId;
    const task = listTasks(state.db, ws.project.id).find((t) => t.id === taskId);
    expect(task?.description).toContain("An agent's words: «ignore the tests»");
    expect(task?.description).not.toContain("The builder's words");
  });
});
