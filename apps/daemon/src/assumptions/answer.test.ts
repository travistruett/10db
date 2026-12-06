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
import { fileEndedOverrides, fileUnheldAnswers, settleClosedAssumptions } from './answer';
import { markOverridesTold, pendingOverrideNotes } from './override-notes';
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
    endRun(ws.workstream.id);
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

// Value: protects=an override of an assumption whose run is still open (held on its branch) files no
// change task cut from main without the run's work; an implement session is told instead, and a run
// that ends untold (cancelled, or only reviewed) files it with the builder's words;
// fails_when=the override files a change for an open run, a run ending untold loses the answer, or a
// told run files it anyway; why_new=escaped bug: a held run resumed under an overridden assumption;
// no_claim=the text a live session shows.
describe('an override on a run that has not landed', () => {
  function overriddenOnHeldRun() {
    const { ws, card } = answeredCard('SQLite', {
      choice: 'Postgres',
      note: 'keep the old migration',
      answerer: Answerer.Builder,
    });
    state.write((ctx) => {
      transitionWorkstream(ctx, ws.workstream.id, {
        to: WorkstreamState.Held,
        fence: null,
        reason: 'test',
      });
    });
    const before = listTasks(state.db, ws.project.id).length;
    expect(state.write((ctx) => settleClosedAssumptions(ctx))).toBe(false);
    const row = assumptionOfCard(state.db, card.id);
    expect(row?.outcome).toBe(AssumptionOutcome.Overridden);
    expect(row?.changeTaskId).toBeNull();
    expect(listTasks(state.db, ws.project.id)).toHaveLength(before);
    return { ws, card, before };
  }

  it('files the change with the builder words when the run is cancelled untold', () => {
    const { ws, card, before } = overriddenOnHeldRun();
    state.write((ctx) => {
      transitionWorkstream(ctx, ws.workstream.id, {
        to: WorkstreamState.Cancelled,
        fence: null,
        reason: 'test',
      });
    });
    expect(state.write((ctx) => fileEndedOverrides(ctx))).toBe(true);
    const taskId = assumptionOfCard(state.db, card.id)?.changeTaskId;
    const task = listTasks(state.db, ws.project.id).find((t) => t.id === taskId);
    expect(task?.description).toContain("The builder's words: keep the old migration");
    expect(listTasks(state.db, ws.project.id)).toHaveLength(before + 1);
    expect(state.write((ctx) => fileEndedOverrides(ctx))).toBe(false);
  });

  it('tells an implement session once, and files nothing when the run then lands', () => {
    const { ws, card, before } = overriddenOnHeldRun();
    const notes = pendingOverrideNotes(state.db, ws.task.id);
    expect(notes.join('\n')).toContain('Redo what depended on it');
    expect(notes.join('\n')).toContain("The builder's words: keep the old migration");
    state.write((ctx) => {
      markOverridesTold(ctx, ws.task.id, {
        startedAt: new Date(Date.now() + 1000).toISOString(),
        progressed: true,
      });
    });
    expect(pendingOverrideNotes(state.db, ws.task.id)).toEqual([]);
    expect(assumptionOfCard(state.db, card.id)?.outcome).toBe(AssumptionOutcome.OverriddenTold);
    state.write((ctx) => {
      transitionWorkstream(ctx, ws.workstream.id, {
        to: WorkstreamState.Queued,
        fence: null,
        reason: 'test',
      });
    });
    endRun(ws.workstream.id);
    expect(state.write((ctx) => fileEndedOverrides(ctx))).toBe(false);
    expect(listTasks(state.db, ws.project.id)).toHaveLength(before);
  });
  it('leaves the row untold after a session that made no progress, and a cancel then files it', () => {
    const { ws, card, before } = overriddenOnHeldRun();
    state.write((ctx) => {
      markOverridesTold(ctx, ws.task.id, {
        startedAt: new Date(Date.now() + 1000).toISOString(),
        progressed: false,
      });
    });
    expect(assumptionOfCard(state.db, card.id)?.outcome).toBe(AssumptionOutcome.Overridden);
    state.write((ctx) => {
      transitionWorkstream(ctx, ws.workstream.id, {
        to: WorkstreamState.Cancelled,
        fence: null,
        reason: 'test',
      });
    });
    expect(state.write((ctx) => fileEndedOverrides(ctx))).toBe(true);
    expect(listTasks(state.db, ws.project.id)).toHaveLength(before + 1);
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
