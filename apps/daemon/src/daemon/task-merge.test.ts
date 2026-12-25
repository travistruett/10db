import {
  PlanDraft,
  ShapeMessageAuthor,
  ShapeMessageKind,
  ShapeOrigin,
  TaskStatus,
  type ShapeId,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import {
  createTestStore,
  getGoal,
  getTask,
  insertPerson,
  insertPlanSession,
  insertShapeMessage,
  listJudgeCalls,
  listShapeLinks,
  listShapeProposals,
  seedProject,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { systemClock } from '../clock';
import { createEventBus, createLiveFrames, createStateStore } from '../events';
import { createExploreEngine } from '../conversation';
import { createJudge } from '../judge';
import { silentLogger } from '../log';
import { mintSessionToken } from '../mcp';
import { readPlanRecordPage } from '../plan-record';
import { FakeAdapter } from '../sessions';
import { createShapeService, reconcileDraft } from '../shape';
import { createShapeServices } from './shape-services';
import { tempDir } from '../../test/fixtures';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** A fake OpenRouter that answers every yes/no question with `yes`. */
const openRouterSaying =
  (yes: number): typeof fetch =>
  (_input, init) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      questions?: Record<string, unknown>;
    };
    return Promise.resolve(
      Response.json({
        model: 'typesafe/jev-1.13-20260917',
        answers: Object.fromEntries(
          Object.keys(body.questions ?? {}).map((id) => [id, { type: 'noul', noul: yes }]),
        ),
        usage: { input_tokens: 10, output_tokens: 2, cost: 0 },
      }),
    );
  };

/** A plan with one goal: two small `api` tasks, the second after the first, and a `ui` one after both. */
function plan(yes: number) {
  const handle = createTestStore();
  cleanups.push(() => {
    handle.close();
  });
  const files = tempDir('task merge');
  cleanups.push(() => {
    files.cleanup();
  });
  const state = createStateStore(handle.store, createEventBus());
  const projectId = seedProject(handle.store).id;
  state.write((ctx) => insertPerson(ctx, { handle: 'me', name: 'Me', isBuilder: true }));
  const judge = createJudge({
    state,
    clock: systemClock,
    fetch: openRouterSaying(yes),
    readCredential: () => Promise.resolve({ kind: 'openrouter', key: 'router-key-0123' }),
    decisionModelIds: () => null,
    off: false,
    logger: silentLogger,
  });
  const adapter = new FakeAdapter({});
  const engine = createExploreEngine({
    state,
    adapter,
    clock: systemClock,
    log: silentLogger,
    dataDir: files.path,
    frames: createLiveFrames(),
    bus: createEventBus(),
    mintToken: mintSessionToken,
    accountBlocked: () => null,
    defaultPauseMs: 30 * 60_000,
  });
  const shape = createShapeService({
    state,
    adapter,
    engine,
    clock: systemClock,
    log: silentLogger,
    launch: () => {
      throw new Error('this test starts no session');
    },
    filesDir: files.path,
    joiningProblem: () => null,
    judge,
  });
  const shapeId = state.write((ctx) =>
    insertPlanSession(ctx, {
      projectId,
      title: 'Plan',
      origin: ShapeOrigin.App,
      tabPosition: null,
    }),
  ).shape.id;
  state.write((ctx) => {
    const source = insertShapeMessage(ctx, shapeId, {
      author: ShapeMessageAuthor.Builder,
      kind: ShapeMessageKind.Text,
      body: 'Do this',
    }).id;
    const row = (key: string, areas: string[], depends_on: string[]) => ({
      key,
      title: `Task ${key}`,
      areas,
      size: 'S',
      depends_on,
      criteria: [`${key} works`],
      sourceMessageIds: [source],
    });
    const round = reconcileDraft(
      ctx,
      shapeId,
      PlanDraft.parse({
        goals: [
          {
            key: 'g',
            title: 'Goal',
            objective: 'Ship it',
            ceremony: 'direct',
            sourceMessageIds: [source],
            criteria: [{ text: 'Two is proven', check: 'task', task: 'a2' }],
            tasks: [row('a1', ['api'], []), row('a2', ['api'], ['a1']), row('w1', ['ui'], ['a2'])],
          },
        ],
      }),
    );
    if (!round.ok) throw new Error(round.errors.join('; '));
  });
  const convert = async () => {
    const outcome = await shape.convert(
      shapeId,
      listShapeProposals(state.db, shapeId).map((p) => p.id),
    );
    if (!outcome.ok) throw new Error(outcome.errors.join('; '));
    return outcome;
  };
  return { state, shape, shapeId, convert };
}

const taskOf = (w: ReturnType<typeof plan>, shapeId: ShapeId, key: string): TaskDto => {
  const id = listShapeLinks(w.state.db, shapeId).findLast((l) => l.key === key)?.taskId;
  if (id === undefined || id === null) throw new Error(`no task ${key}`);
  return getTask(w.state.db, id);
};

const calls = (w: ReturnType<typeof plan>) =>
  listJudgeCalls(w.state.db, 100).filter((c) => c.decision === 'task_merge');

describe("the judge merging a goal's small proposals", () => {
  it('makes one task of those that belong together, and Split Back restores them', async () => {
    const w = plan(0.95);
    const outcome = await w.convert();
    const { shapeId } = w;
    const merged = taskOf(w, shapeId, 'a1');
    expect(taskOf(w, shapeId, 'a2').id).toBe(merged.id);
    expect(merged.title).toBe('Task a1; Task a2');
    expect(merged.acceptanceCriteria).toEqual(['a1 works', 'a2 works']);
    expect(merged.dependsOn).toEqual([]);
    const web = taskOf(w, shapeId, 'w1');
    expect(web.dependsOn).toEqual([merged.id]);
    expect(outcome.results[0]?.taskIds).toEqual([merged.id, web.id]);
    expect(calls(w)).toMatchObject([{ answer: 'one_task', outcome: 'acted', taskId: merged.id }]);
    // The Plan's list names the one task once, and either of its keys finds it.
    const listed = (q?: string) => {
      const page = readPlanRecordPage(w.state.db, shapeId, 'tasks', { q, page: 1, pageSize: 25 });
      return page.list === 'tasks' ? page.rows.map((r) => r.taskId) : [];
    };
    expect(listed()).toEqual([merged.id, web.id]);
    expect(listed('a2')).toEqual([merged.id]);

    w.shape.splitTask(shapeId, merged.id);

    const one = taskOf(w, shapeId, 'a1');
    const two = taskOf(w, shapeId, 'a2');
    expect(one).toMatchObject({
      id: merged.id,
      title: 'Task a1',
      acceptanceCriteria: ['a1 works'],
      dependsOn: [],
    });
    expect(two).toMatchObject({
      title: 'Task a2',
      acceptanceCriteria: ['a2 works'],
      dependsOn: [one.id],
      status: TaskStatus.Open,
      goalId: one.goalId,
    });
    expect(getTask(w.state.db, web.id).dependsOn).toEqual([two.id]);
    if (one.goalId === null || one.goalId === undefined) throw new Error('no goal');
    expect(getGoal(w.state.db, one.goalId).criteria.map((c) => c.taskId)).toEqual([two.id]);
    expect(calls(w)).toMatchObject([{ outcome: 'overridden' }]);
  });

  it('leaves the one task unstarted on Accept and Start, so it can still be split back', async () => {
    const w = plan(0.95);
    const started: TaskId[] = [];
    const api = createShapeServices({
      shape: w.shape,
      state: w.state,
      clock: systemClock,
      log: silentLogger,
      startTasks: (_projectId, _title, taskIds) => {
        started.push(...taskIds);
        return Promise.resolve();
      },
    });

    const answer = await api.convertShape(w.shapeId, {
      proposalIds: listShapeProposals(w.state.db, w.shapeId).map((p) => p.id),
      start: true,
    });

    const merged = taskOf(w, w.shapeId, 'a1');
    const web = taskOf(w, w.shapeId, 'w1');
    expect(started).toEqual([]);
    expect(answer.kind === 'converted' ? answer.result.start?.left : []).toMatchObject([
      { taskId: merged.id, why: 'it was made from 2 plan tasks, which you can still split back' },
      { taskId: web.id, why: 'waits for Task a1; Task a2' },
    ]);
    w.shape.splitTask(w.shapeId, merged.id);
    expect(taskOf(w, w.shapeId, 'a2').id).not.toBe(merged.id);
  });

  it('keeps them apart when the judge is not sure', async () => {
    const w = plan(0.5);
    await w.convert();
    expect(taskOf(w, w.shapeId, 'a2').id).not.toBe(taskOf(w, w.shapeId, 'a1').id);
    expect(calls(w)).toMatchObject([{ answer: 'separate', outcome: 'below_floor' }]);
  });
});
