import {
  BatchState,
  CARD_RESOLVES_WHEN,
  InboxKind,
  InboxState,
  TaskStatus,
  QuestionCategory,
  Urgency,
  type BatchId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  createTestStore,
  getInboxItem,
  insertBatch,
  insertInboxItem,
  setTaskStatus,
  transitionBatch,
  type Json,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService, type InboxService } from '../inbox';
import {
  resolveFinishedFailedCards,
  resolveOverBatchCards,
  resolveRerunFailedCards,
} from './stale-cards';

let close: () => void;
let store: Store;
let state: StateStore;
let inbox: InboxService;

beforeEach(() => {
  const test = createTestStore(() => new Date('2026-12-05T09:00:00.000Z'));
  store = test.store;
  close = test.close;
  state = createStateStore(store, createEventBus());
  inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onAcceptanceAnswer: () => undefined,
  });
});
afterEach(() => {
  close();
});

function card(
  projectId: ReturnType<typeof seedWorkstream>['project']['id'],
  title: string,
  foldKey: string | null,
  detail: Record<string, Json> | null,
  workstreamId: WorkstreamId,
) {
  return store.write((ctx) =>
    insertInboxItem(ctx, {
      projectId,
      kind: InboxKind.Flag,
      title,
      body: 'It stopped.',
      options: [],
      recommendation: null,
      category: QuestionCategory.Other,
      urgency: Urgency.Normal,
      detail,
      foldKey,
      targets: [{ workstreamId, sessionId: null }],
    }),
  ).value;
}

describe('stale failure and batch cards', () => {
  it('closes a failure card of a closed task and a branch card of an abandoned batch', () => {
    const closed = seedWorkstream(store, { title: 'Closed' });
    const open = seedWorkstream(store, { project: closed.project, title: 'Open' });
    const failedCard = (taskId: TaskId, workstreamId: WorkstreamId, title: string) =>
      card(closed.project.id, title, `failed:${taskId}`, null, workstreamId);
    const cancelled = failedCard(closed.task.id, closed.workstream.id, 'Nothing was built: Closed');
    const control = failedCard(open.task.id, open.workstream.id, 'Nothing was built: Open');
    store.write((ctx) => {
      setTaskStatus(ctx, closed.task.id, TaskStatus.Cancelled);
    });

    const batchId: BatchId = store.write((ctx) => {
      const b = insertBatch(ctx, {
        projectId: closed.project.id,
        title: 'Lost',
        baseBranch: 'main',
      });
      transitionBatch(ctx, b.id, { to: BatchState.Open });
      transitionBatch(ctx, b.id, { to: BatchState.Abandoned });
      return b;
    }).value.id;
    const branch = card(
      closed.project.id,
      'The branch is not ready',
      `batch-branch-failed:${batchId}`,
      { [CARD_RESOLVES_WHEN]: { event: 'branch_ready', batchId } },
      closed.workstream.id,
    );

    resolveFinishedFailedCards(state.db, inbox);
    resolveRerunFailedCards(state.db, inbox);
    resolveOverBatchCards(state.db, inbox);

    expect(getInboxItem(state.db, cancelled.id)).toMatchObject({
      state: InboxState.Resolved,
      detail: { resolution: { by: '10db', reason: 'The task was closed' } },
    });
    expect(getInboxItem(state.db, branch.id)).toMatchObject({
      state: InboxState.Resolved,
      detail: { resolution: { by: '10db', reason: '"Lost" is gone' } },
    });
    expect(getInboxItem(state.db, control.id).state).toBe(InboxState.Open);
  });
});
