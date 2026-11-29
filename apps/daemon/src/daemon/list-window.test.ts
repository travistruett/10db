import {
  BatchState,
  BoardStatus,
  LIST_SETTLED_WINDOW,
  TaskStatus,
  type BatchDto,
  type BatchId,
  WorkstreamState,
  type GoalId,
  type ListReach,
  type TaskDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { windowBatches, windowRunIds, windowTasks, type RunPlace } from './list-window';

let counter = 0;

function task(patch: Partial<TaskDto> & { readonly settled?: boolean } = {}): TaskDto {
  counter += 1;
  const { settled, ...rest } = patch;
  // A cast at the fixture: only the fields the window reads are filled.
  return {
    id: `task_${String(counter).padStart(4, '0')}` as TaskId,
    status: settled === true ? TaskStatus.Done : TaskStatus.Open,
    boardStatus: settled === true ? BoardStatus.Done : BoardStatus.Ready,
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, counter)).toISOString(),
    dependsOn: [],
    goalId: null,
    ...rest,
  } as TaskDto;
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

describe('windowTasks', () => {
  it('keeps open tasks and the newest settled ones, and reaches older ones on request', () => {
    const open = task();
    const old = Array.from({ length: LIST_SETTLED_WINDOW + 5 }, () => task({ settled: true }));
    expect(ids(windowTasks([open, ...old], {}))).toEqual([open.id, ...ids(old.slice(5))]);

    const goalId = 'goal_0001' as GoalId;
    // The older settled tasks first, so the newest fifty are the fillers.
    const ofGoal = task({ settled: true, goalId });
    const named = task({ settled: true });
    const dependency = task({ settled: true });
    const forgotten = task({ settled: true });
    const fillers = Array.from({ length: LIST_SETTLED_WINDOW }, () => task({ settled: true }));
    const waiting = task({ dependsOn: [dependency.id] });
    const all = [ofGoal, named, dependency, forgotten, ...fillers, waiting];

    expect(ids(windowTasks(all, {}))).toEqual(
      [...ids(fillers), waiting.id, dependency.id].sort(order(all)),
    );
    expect(ids(windowTasks(all, { goalId }))).toContain(ofGoal.id);
    expect(ids(windowTasks(all, { taskIds: [named.id] }))).toContain(named.id);
    expect(windowTasks(all, { history: true })).toEqual(all);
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
    const kept = task();
    const forgotten = task({ settled: true });
    const runs = [
      { taskId: kept.id, batchId: shippedForOpenTask.id },
      { taskId: kept.id, batchId: fix.id },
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
  it('keeps unfinished runs, a listed task’s latest run and an open task’s runs, and reaches the rest on request', () => {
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
    // A removed task is not listed; Factory still shows its latest run.
    const removedOld = run('task_9999' as TaskId, WorkstreamState.Failed);
    const removedLatest = run('task_9999' as TaskId, WorkstreamState.Failed);
    const runs = [
      openOld,
      openLatest,
      settledOld,
      settledLatest,
      forgottenRun,
      removedOld,
      removedLatest,
    ];
    const listed = [open, settled, forgotten];
    const windowed = [open, settled];
    const ids = (reach: ListReach) => [...windowRunIds(runs, listed, windowed, reach)].sort();

    expect(ids({})).toEqual([openOld.id, openLatest.id, settledLatest.id, removedLatest.id].sort());
    expect(ids({ taskIds: [forgotten.id] })).toContain(forgottenRun.id);
    expect(ids({ goalId })).toContain(settledOld.id);
    expect(ids({ history: true })).toEqual(runs.map((r) => r.id).sort());
  });
});

/** Orders IDs as `all` does. */
function order(all: readonly TaskDto[]) {
  const index = new Map(all.map((t, i) => [t.id as string, i]));
  return (a: string, b: string) => (index.get(a) ?? 0) - (index.get(b) ?? 0);
}
