import {
  InvalidError,
  mintId,
  PlanDraft,
  ShapeFindingSeverity,
  ShapeMessageAuthor,
  ShapeMessageKind,
  ShapeOrigin,
  ShapeReviewer,
  type ConversationId,
} from '@10db/contracts';
import {
  createTestStore,
  insertPerson,
  insertPlanSession,
  insertShapeMessage,
  listShapeFindings,
  seedProject,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { reconcileDraft } from './rounds';
import { createReviewerRuns } from './reviewer-runs';

let handle: ReturnType<typeof createTestStore> | undefined;
afterEach(() => {
  handle?.close();
  handle = undefined;
});

const looseTask = (key: string) => ({
  key,
  title: `Task ${key}`,
  areas: ['api'],
  size: 'S',
  ceremony: 'direct',
  criteria: ['Done'],
});

describe('a reviewer session 10db starts', () => {
  it('reports under its own lens, and only on the efforts of its run', () => {
    handle = createTestStore();
    const { store } = handle;
    const projectId = seedProject(store).id;
    const state = createStateStore(store, createEventBus());
    const shapeId = state.write((ctx) => {
      insertPerson(ctx, { handle: 'me', name: 'Me', isBuilder: true });
      const id = insertPlanSession(ctx, {
        projectId,
        title: 'Plan',
        origin: ShapeOrigin.App,
        tabPosition: null,
      }).shape.id;
      const source = insertShapeMessage(ctx, id, {
        author: ShapeMessageAuthor.Builder,
        kind: ShapeMessageKind.Text,
        body: 'Do these',
      }).id;
      const draft = {
        looseTasks: [looseTask('t1'), looseTask('t2')].map((t) => ({
          ...t,
          sourceMessageIds: [source],
        })),
      };
      const round = reconcileDraft(ctx, id, PlanDraft.parse(draft));
      if (!round.ok) throw new Error(round.errors.join('; '));
      return id;
    });

    // Only the engine is stubbed: the run's conversation, its brief and the finding are real rows.
    const queued: ConversationId[] = [];
    const runs = createReviewerRuns({
      state,
      log: silentLogger,
      clock: new ManualClock(),
      engine: {
        queued: (id) => {
          queued.push(id);
        },
        unretire: () => undefined,
        retire: () => Promise.resolve(),
        stop: () => Promise.resolve(),
      },
      announce: () => undefined,
      notice: () => undefined,
    });
    runs.start(shapeId, projectId, [
      { slot: ShapeReviewer.Scope, brief: 'Review t1 for scope', effortKeys: ['t1'], tasks: [] },
    ]);
    const conversationId = queued[0];
    if (conversationId === undefined) throw new Error('the scope reviewer was not queued');
    const sessionId = mintId('Session');
    runs.begin(conversationId, sessionId);

    // The model names another lens; the finding is stamped with the run's.
    runs.report(sessionId, {
      effortKey: 't1',
      reviewer: ShapeReviewer.Engineering,
      finding: { kind: 'finding', severity: ShapeFindingSeverity.High, text: 'Too broad' },
    });
    expect(listShapeFindings(store.db, shapeId).map((f) => [f.effortKey, f.reviewer])).toEqual([
      ['t1', ShapeReviewer.Scope],
    ]);

    // An effort outside the run is refused, and nothing is written for it.
    expect(() =>
      runs.report(sessionId, {
        effortKey: 't2',
        finding: { kind: 'finding', severity: ShapeFindingSeverity.Low, text: 'Unclear' },
      }),
    ).toThrow(InvalidError);
    expect(listShapeFindings(store.db, shapeId)).toHaveLength(1);
  });
});
