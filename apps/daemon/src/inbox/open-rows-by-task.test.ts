import {
  createTestStore,
  insertTask,
  insertWorkstream,
  pageInbox,
  seedProject,
  type Store,
} from '@10db/db';
import {
  BuilderOwns,
  InboxKind,
  InboxListState,
  InboxPageQuery,
  Urgency,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BY_ANSWER, CardTier, decidedByBuilder, flagCard } from './index';

let close: () => void;
let store: Store;
beforeEach(() => {
  ({ store, close } = createTestStore());
});
afterEach(() => {
  close();
});

describe("the Inbox's open rows", () => {
  it('never put cards about different tasks in one row, and give each card its task', () => {
    const projectId = seedProject(store, { name: 'Ampsio' }).id;
    const runOf = (title: string): WorkstreamId => {
      const task = store.write((ctx) =>
        insertTask(ctx, projectId, {
          title,
          description: '',
          acceptanceCriteria: ['x'],
          areas: ['api'],
        }),
      ).value;
      return store.write((ctx) =>
        insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
      ).value.id;
    };
    // Two identical failures with no answers: only the task they are about tells them apart.
    for (const run of [runOf('Task A'), runOf('Task B')]) {
      store.write((ctx) =>
        flagCard(ctx, {
          projectId,
          workstreamId: run,
          tier: CardTier.Ask,
          urgency: Urgency.Normal,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.Guardrails),
          title: "A task's session stopped with an error",
          body: 'The session ended.',
          options: [],
          recommendation: null,
          foldKey: `failed:${run}`,
        }),
      );
    }
    const page = pageInbox(
      store.db,
      InboxPageQuery.parse({ state: InboxListState.Open, kind: InboxKind.Flag }),
      { connectedTeams: [] },
    );
    expect(page.rows).toHaveLength(2);
    expect(page.items.map((item) => item.work?.title).sort()).toEqual(['Task A', 'Task B']);
  });
});
