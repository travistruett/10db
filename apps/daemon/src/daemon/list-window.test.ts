import {
  BatchState,
  LIST_SETTLED_WINDOW,
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type GoalId,
  type ListReach,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  createTestStore,
  insertOnboardingTask,
  insertTask,
  insertWorkstream,
  listTasks,
  listTaskWindowPlaces,
  listWorkstreamPlaces,
  seedProject,
  setTaskStatus,
  type TaskWindowPlace,
} from '@10db/db';
import { describe, expect, it } from 'vitest';
import { windowBatches, windowRunIds, windowTaskIds, type RunPlace } from './list-window';

let counter = 0;

function task(patch: Partial<TaskWindowPlace> = {}): TaskWindowPlace {
  counter += 1;
  return {
    id: `task_${String(counter).padStart(4, '0')}` as TaskId,
    goalId: null,
    dependsOn: [],
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, counter)).toISOString(),
    settled: false,
    ...patch,
  };
}

function batch(patch: Partial<BatchDto> = {}): BatchDto {
  counter += 1;
  // A cast at the fixture: only the fields the window reads are filled.
  return {
    id: `batch_${String(counter).padStart(4, '0')}` as BatchId,
    state: BatchState.Shipped,
    ciFixOf: null,
    ...patch,
  } as BatchDto;
}

const ids = (list: readonly { readonly id: string }[]) => list.map((item) => item.id);
const kept = (tasks: readonly TaskWindowPlace[], reach: ListReach) => {
  const keep = windowTaskIds(tasks, reach);
  return ids(tasks.filter((t) => keep.has(t.id)));
};

describe('windowTaskIds', () => {
  it('keeps open tasks and the newest settled ones, and reaches older ones on request', () => {
    const open = task();
    const old = Array.from({ length: LIST_SETTLED_WINDOW + 5 }, () => task({ settled: true }));
    expect(kept([open, ...old], {})).toEqual([open.id, ...ids(old.slice(5))]);

    const goalId = 'goal_0001' as GoalId;
    // The older settled tasks first, so the newest fifty are the fillers.
    const ofGoal = task({ settled: true, goalId });
    const named = task({ settled: true });
    const dependency = task({ settled: true });
    const forgotten = task({ settled: true });
    const fillers = Array.from({ length: LIST_SETTLED_WINDOW }, () => task({ settled: true }));
    const waiting = task({ dependsOn: [dependency.id] });
    const all = [ofGoal, named, dependency, forgotten, ...fillers, waiting];

    expect(kept(all, {})).toEqual([...ids(fillers), waiting.id, dependency.id].sort(order(all)));
    expect(kept(all, { goalId })).toContain(ofGoal.id);
    expect(kept(all, { taskIds: [named.id] })).toContain(named.id);
    expect(kept(all, { history: true })).toEqual(ids(all));
  });

  it('ranks fifty visible tasks without spending a history place on a live setup task', () => {
    // Value: protects=the Board keeps its promised visible history while setup work runs;
    //   fails_when=a hidden setup row consumes one of fifty settled places;
    //   why_new=escaped bug; no_claim=the setup run is safe to start
    const { store, close } = createTestStore();
    try {
      const project = seedProject(store);
      const input = (title: string) => ({
        title,
        acceptanceCriteria: ['x'],
        areas: ['api'],
      });
      const old = store.write((ctx) => insertTask(ctx, project.id, input('Named old'))).value;
      const recent = Array.from(
        { length: LIST_SETTLED_WINDOW },
        (_, index) =>
          store.write((ctx) => insertTask(ctx, project.id, input(`Recent ${String(index)}`))).value,
      );
      store.write((ctx) => {
        for (const visible of [old, ...recent]) setTaskStatus(ctx, visible.id, TaskStatus.Done);
      });
      const settledSetup = store.write((ctx) =>
        insertOnboardingTask(ctx, input('Old repair setup'), project.id),
      ).value;
      store.write((ctx) => {
        setTaskStatus(ctx, settledSetup.id, TaskStatus.Done);
      });
      const liveSetup = store.write((ctx) =>
        insertOnboardingTask(ctx, input('Live repair setup'), project.id),
      ).value;
      const setupRun = store.write((ctx) =>
        insertWorkstream(ctx, liveSetup.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        }),
      ).value;

      const places = listTaskWindowPlaces(store.db, project.id);
      const visible = new Set(listTasks(store.db, project.id).map((row) => row.id));
      const visibleWindow = (reach: ListReach) => {
        const kept = windowTaskIds(places, reach);
        return places.filter((row) => kept.has(row.id) && visible.has(row.id)).map((row) => row.id);
      };

      expect(visibleWindow({})).toEqual(recent.map((row) => row.id));
      expect(visibleWindow({ taskIds: [old.id] })).toEqual([
        old.id,
        ...recent.map((row) => row.id),
      ]);
      expect(
        listWorkstreamPlaces(store.db, { projectId: project.id }).map((row) => row.id),
      ).toEqual([setupRun.id]);
    } finally {
      close();
    }
  });
});

describe('windowBatches', () => {
  it('keeps unfinished batches, the batches the window tasks ran in, and the fixes around them, newest first', () => {
    const shippedOld = batch();
    const shippedForOpenTask = batch();
    const root = batch();
    const fix = batch({ ciFixOf: root.id });
    const open = batch({ state: BatchState.Open });
    const all = [shippedOld, shippedForOpenTask, root, fix, open];
    const keptTask = task();
    const forgotten = task({ settled: true });
    const runs = [
      { taskId: keptTask.id, batchId: shippedForOpenTask.id },
      { taskId: keptTask.id, batchId: fix.id },
      { taskId: forgotten.id, batchId: shippedOld.id },
    ];
    const window = windowBatches(all, runs, new Set([forgotten.id]), {});
    expect(ids(window)).toEqual([open.id, fix.id, root.id, shippedForOpenTask.id]);
    expect(ids(windowBatches(all, runs, new Set(), {}))).toContain(shippedOld.id);
    // A removed task is not listed, so it is never left out: its closed batch stays.
    const removed = task();
    const closed = batch({ state: BatchState.Closed });
    expect(
      ids(windowBatches([closed], [{ taskId: removed.id, batchId: closed.id }], new Set(), {})),
    ).toEqual([closed.id]);
    expect(ids(windowBatches(all, runs, new Set(), { history: true }))).toEqual(
      [...ids(all)].reverse(),
    );
  });
});

describe('windowRunIds', () => {
  it('keeps unfinished runs and a listed task’s latest run, and reaches a task’s earlier runs on request', () => {
    const goalId = 'goal_0001' as GoalId;
    let runCount = 0;
    const run = (taskId: TaskId, state: WorkstreamState = WorkstreamState.Done): RunPlace => {
      runCount += 1;
      return { id: `ws_${String(runCount).padStart(4, '0')}` as WorkstreamId, taskId, state };
    };
    const open = task();
    const settled = task({ settled: true, goalId });
    const forgotten = task({ settled: true });
    const openOld = run(open.id, WorkstreamState.Failed);
    const openLatest = run(open.id, WorkstreamState.Done);
    const settledOld = run(settled.id);
    const settledLatest = run(settled.id);
    const forgottenRun = run(forgotten.id);
    // A removed task is in no list, and Factory hides its finished runs.
    const removedOld = run('task_9999' as TaskId, WorkstreamState.Failed);
    const removedLatest = run('task_9999' as TaskId, WorkstreamState.Failed);
    const removedLive = run('task_9999' as TaskId, WorkstreamState.Running);
    const runs = [
      openOld,
      openLatest,
      settledOld,
      settledLatest,
      forgottenRun,
      removedOld,
      removedLatest,
      removedLive,
    ];
    const windowed = [open, settled];
    const reached = (reach: ListReach) => [...windowRunIds(runs, windowed, reach)].sort();

    expect(reached({})).toEqual([openLatest.id, settledLatest.id, removedLive.id].sort());
    expect(reached({ taskIds: [open.id] })).toContain(openOld.id);
    expect(reached({ goalId })).toContain(settledOld.id);
    // A task the window leaves out has no run in the list, named or not: its task is not sent either.
    expect(reached({ taskIds: [forgotten.id] })).not.toContain(forgottenRun.id);
    expect(reached({ history: true })).toEqual(runs.map((r) => r.id).sort());
  });
});

/** Orders IDs as `all` does. */
function order(all: readonly TaskWindowPlace[]) {
  const index = new Map(all.map((t, i) => [t.id as string, i]));
  return (a: string, b: string) => (index.get(a) ?? 0) - (index.get(b) ?? 0);
}
