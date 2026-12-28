import {
  BatchState,
  BoardStatus,
  ConflictError,
  EventType,
  GoalStatus,
  TaskHasDependentsError,
  TaskStartedError,
  TaskStatus,
  WorkstreamState as S,
  NotFoundError,
  PullRequestState,
  mintId,
  type BatchId,
  type TaskId,
  type WorkstreamId,
  type WorkstreamState,
} from '@10db/contracts';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../schema';
import { insertBatch } from './batches';
import { insertBoardColumn } from './board-columns';
import {
  countLanes,
  getWorkstream,
  insertWorkstream,
  setWorkstreamNotice,
  transitionWorkstream,
} from './workstreams';
import { goalDigest, listGoalSummaries } from './goal-digest';
import { insertGoal } from './goals';
import { HoldReason, holdTask, resumeTask } from './holds';
import { insertPass, leavePass } from './passes';
import { insertSession } from './sessions';
import type { Store } from './store';
import {
  cancelTask,
  closeTask,
  getTask,
  insertTask,
  listTasks,
  moveTask,
  removeTaskFromBoard,
  reopenTask,
} from './tasks';
import { insertPerson } from './team';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

function seedQueued(title = 'A', dependsOn: TaskId[] = []) {
  const project = seedProject(store);
  return seedQueuedIn(project.id, title, dependsOn);
}

function seedQueuedIn(
  projectId: ReturnType<typeof seedProject>['id'],
  title: string,
  dependsOn: TaskId[] = [],
) {
  const task = store.write((ctx) =>
    insertTask(ctx, projectId, { title, acceptanceCriteria: ['x'], areas: ['api'], dependsOn }),
  ).value;
  const ws = store.write((ctx) =>
    insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
  ).value;
  return { projectId, task, ws };
}

function walk(wsId: WorkstreamId, states: WorkstreamState[]) {
  for (const to of states)
    store.write((ctx) => transitionWorkstream(ctx, wsId, { to, fence: null }));
}

describe('holdTask', () => {
  it('holds a queued task that has not run: the run is HELD and the task shows as blocked', () => {
    const { task, ws } = seedQueued();
    const { value, events } = store.write((ctx) => holdTask(ctx, task.id));
    expect(value).toMatchObject({ id: ws.id, state: S.Held });
    expect(getWorkstream(store.db, ws.id).state).toBe(S.Held);
    expect(getTask(store.db, task.id)).toMatchObject({
      status: TaskStatus.Open,
      boardStatus: BoardStatus.Blocked,
      workstreamId: ws.id,
    });
    expect(events).toEqual([
      expect.objectContaining({
        type: EventType.WorkstreamChanged,
        entityId: ws.id,
        data: { from: S.Queued, to: S.Held, reason: 'held by the builder' },
      }),
    ]);
  });

  it('says on the task who held it and that Start moves it, in a list too', () => {
    const { projectId, task, ws } = seedQueued();
    store.write((ctx) => holdTask(ctx, task.id));
    const blocked = { why: 'Held by the builder', next: 'Start it from its card' };
    expect(getTask(store.db, task.id).blocked).toEqual(blocked);
    expect(listTasks(store.db, projectId)[0]?.blocked).toEqual(blocked);

    store.write((ctx) => resumeTask(ctx, task.id));
    expect(getTask(store.db, task.id).blocked).toBeUndefined();
    store.write((ctx) => holdTask(ctx, task.id, HoldReason.Agent));
    expect(getTask(store.db, task.id).blocked?.why).toBe('Held by an agent');
    // A notice on the held run emits HELD to HELD; the hold's own reason still stands.
    store.write((ctx) =>
      setWorkstreamNotice(ctx, ws.id, { key: 'wait', tone: 'info', line: 'Waiting', body: 'x' }),
    );
    expect(getTask(store.db, task.id).blocked?.why).toBe('Held by an agent');
    // A hold that left no reason on record still says it is held.
    store.db.delete(schema.events).where(eq(schema.events.entityId, ws.id)).run();
    expect(getTask(store.db, task.id).blocked?.why).toBe('Held; no reason was recorded');
  });

  it('leaves the queue and takes no lane', () => {
    const { task } = seedQueued();
    store.write((ctx) => holdTask(ctx, task.id));
    expect(countLanes(store.db).global).toBe(0);
  });

  it('holding a held task answers it again and emits nothing', () => {
    const { task, ws } = seedQueued();
    store.write((ctx) => holdTask(ctx, task.id));
    const again = store.write((ctx) => holdTask(ctx, task.id));
    expect(again.value.id).toBe(ws.id);
    expect(again.events).toEqual([]);
  });

  it('refuses a task that has not started', () => {
    const project = seedProject(store);
    const task = store.write((ctx) =>
      insertTask(ctx, project.id, { title: 'N', acceptanceCriteria: ['x'], areas: ['api'] }),
    ).value;
    expect(() => store.write((ctx) => holdTask(ctx, task.id))).toThrow(ConflictError);
    expect(() => store.write((ctx) => holdTask(ctx, task.id))).toThrow(/hasn't been started/);
  });

  it('answers NotFoundError for an unknown task', () => {
    expect(() => store.write((ctx) => holdTask(ctx, mintId('Task')))).toThrow(NotFoundError);
  });

  it.each<[string, WorkstreamState[]]>([
    ['STARTING', [S.Starting]],
    ['RUNNING', [S.Starting, S.Running]],
    ['VERIFYING', [S.Starting, S.Running, S.Verifying]],
    ['WAITING_HUMAN', [S.Starting, S.Running, S.WaitingHuman]],
    ['PAUSED_LIMIT', [S.Starting, S.PausedLimit]],
    ['FAILED', [S.Starting, S.Running, S.Failed]],
    ['DONE', [S.Starting, S.Running, S.Verifying, S.Done]],
    ['CANCELLED', [S.Cancelled]],
  ])('refuses a task whose run is %s, and names the way to stop it', (_name, path) => {
    const { task, ws } = seedQueued('Busy');
    walk(ws.id, path);
    const before = getWorkstream(store.db, ws.id).state;
    expect(() => store.write((ctx) => holdTask(ctx, task.id))).toThrow(ConflictError);
    expect(() => store.write((ctx) => holdTask(ctx, task.id))).toThrow(/Busy/);
    expect(getWorkstream(store.db, ws.id).state).toBe(before);
  });

  it('refuses a queued run that already ran a session (a send-back or retry queues again)', () => {
    const { task, ws } = seedQueued('Ran');
    store.write((ctx) =>
      insertSession(ctx, {
        workstreamId: ws.id,
        provider: 'claude',
        model: 'sonnet',
        effort: 'medium',
        mode: 'managed',
        mcpTokenHash: 'hash',
      }),
    );
    expect(() => store.write((ctx) => holdTask(ctx, task.id))).toThrow(/has already run/);
    expect(getWorkstream(store.db, ws.id).state).toBe(S.Queued);
  });

  it('refuses a queued run that was recovered or retried before it ran a session', () => {
    const { task, ws } = seedQueued('Recovered');
    walk(ws.id, [S.Starting, S.Queued]);
    store.db.update(schema.workstreams).set({ recoveryAttempts: 1 }).run();
    expect(() => store.write((ctx) => holdTask(ctx, task.id))).toThrow(/has already run/);
  });

  it('does not let a held task be dragged to another column', () => {
    const { projectId, task } = seedQueued();
    const column = store.write((ctx) => insertBoardColumn(ctx, projectId, { name: 'Later' })).value;
    store.write((ctx) => holdTask(ctx, task.id));
    expect(() =>
      store.write((ctx) => moveTask(ctx, task.id, { to: column.id, after: null, before: null })),
    ).toThrow(ConflictError);
  });
});

describe('resumeTask', () => {
  it('puts a held run back in the queue, as the same run', () => {
    const { task, ws } = seedQueued();
    store.write((ctx) => holdTask(ctx, task.id));
    const { value, events } = store.write((ctx) => resumeTask(ctx, task.id));
    expect(value).toMatchObject({ id: ws.id, state: S.Queued });
    expect(getTask(store.db, task.id).boardStatus).toBe(BoardStatus.InProgress);
    expect(events).toEqual([
      expect.objectContaining({
        type: EventType.WorkstreamChanged,
        data: { from: S.Held, to: S.Queued, reason: 'started again by the builder' },
      }),
    ]);
  });

  it('refuses a task whose run is not held', () => {
    const { task } = seedQueued('Waiting');
    expect(() => store.write((ctx) => resumeTask(ctx, task.id))).toThrow(/isn't held/);
  });
});

describe('removing a held task', () => {
  it('cancels its run and the task in one write, and drops it from the list', () => {
    const { projectId, task, ws } = seedQueued('Held one');
    store.write((ctx) => holdTask(ctx, task.id));
    const { value, events } = store.write((ctx) => cancelTask(ctx, task.id));
    expect(value.status).toBe(TaskStatus.Cancelled);
    expect(getWorkstream(store.db, ws.id).state).toBe(S.Cancelled);
    expect(listTasks(store.db, projectId)).toEqual([]);
    expect(events.map((e) => [e.type, e.entityId])).toEqual([
      [EventType.WorkstreamChanged, ws.id],
      [EventType.TaskChanged, task.id],
    ]);
  });

  it('still refuses a queued task that was never held', () => {
    const { task } = seedQueued();
    expect(() => store.write((ctx) => cancelTask(ctx, task.id))).toThrow(TaskStartedError);
  });

  it('still refuses a held task an open task waits on', () => {
    const { projectId, task, ws } = seedQueued('base');
    store.write((ctx) => holdTask(ctx, task.id));
    store.write((ctx) =>
      insertTask(ctx, projectId, {
        title: 'child',
        acceptanceCriteria: ['x'],
        areas: ['api'],
        dependsOn: [task.id],
      }),
    );
    expect(() => store.write((ctx) => cancelTask(ctx, task.id))).toThrow(TaskHasDependentsError);
    expect(getWorkstream(store.db, ws.id).state).toBe(S.Held);
  });
});

describe('removeTaskFromBoard', () => {
  it('retires a task whose run failed and whose later run was cancelled, keeping both runs', () => {
    const { task, ws: failed } = seedQueued('Done by hand');
    walk(failed.id, [S.Starting, S.Running, S.Failed]);
    const later = store.write((ctx) =>
      insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
    ).value;
    walk(later.id, [S.Cancelled]);

    const { task: value } = store.write((ctx) => removeTaskFromBoard(ctx, task.id)).value;

    expect(value.status).toBe(TaskStatus.Cancelled);
    expect(getWorkstream(store.db, failed.id).state).toBe(S.Failed);
    expect(getWorkstream(store.db, later.id).state).toBe(S.Cancelled);
  });

  it('marks done a task whose finished run merged and whose later runs were cancelled', () => {
    const projectId = seedProject(store).id;
    const task = store.write((ctx) =>
      insertTask(ctx, projectId, {
        title: 'Inbox: UI work',
        acceptanceCriteria: ['x'],
        areas: ['api'],
        dependsOn: [],
      }),
    ).value;
    const batch = (state: BatchState, pr: { url: string; state: PullRequestState } | null) =>
      store.write((ctx) => {
        const { id } = insertBatch(ctx, { projectId, title: 'pass', baseBranch: 'main' });
        ctx.tx
          .update(schema.batches)
          .set({ state, prUrl: pr?.url ?? null, prState: pr?.state ?? null })
          .where(eq(schema.batches.id, id))
          .run();
        return id;
      }).value;
    const run = (batchId: BatchId, states: WorkstreamState[]) => {
      const ws = store.write((ctx) =>
        insertWorkstream(ctx, task.id, {
          batchId,
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        }),
      ).value;
      walk(ws.id, states);
    };
    const shipped = batch(BatchState.Shipped, {
      url: 'https://github.com/o/r/pull/644',
      state: PullRequestState.Merged,
    });
    run(shipped, [S.Starting, S.Running, S.Verifying, S.Done]);
    run(shipped, [S.Cancelled]);
    run(batch(BatchState.Abandoned, null), [S.Cancelled]);
    // Parked by hand before it is removed.
    const column = store.write((ctx) =>
      insertBoardColumn(ctx, projectId, { name: 'Someday' }),
    ).value;
    store.write((ctx) => moveTask(ctx, task.id, { to: column.id, after: null, before: null }));

    const { task: value } = store.write((ctx) => removeTaskFromBoard(ctx, task.id)).value;

    expect(value.status).toBe(TaskStatus.Done);
    expect(value.boardColumnId).toBeNull();
  });
});

describe('closing a task taken out of a pass', () => {
  it('moves it to Done and keeps it there when the pass it left ships, but no other cancelled run', () => {
    const projectId = seedProject(store, {
      delivery: 'pull_request',
      workspaceMode: 'worktree',
    }).id;
    const draft = (title: string, dependsOn: TaskId[] = []) =>
      store.write((ctx) =>
        insertTask(ctx, projectId, { title, acceptanceCriteria: ['x'], areas: ['api'], dependsOn }),
      ).value;
    const owner = store.write((ctx) => insertPerson(ctx, { handle: 'sam', name: 'Sam' })).value;
    const { goal, taskIds } = store.write((ctx) =>
      insertGoal(ctx, projectId, {
        ownerId: owner.id,
        brief: {
          title: 'Polish the Inbox',
          objective: 'The Inbox reads well',
          tasks: [{ key: 'page', title: 'Inbox: UI work', criteria: ['x'], areas: ['api'] }],
        },
      }),
    ).value;
    const pageId = taskIds.get('page');
    if (pageId === undefined) throw new Error('the goal made no task');
    const page = getTask(store.db, pageId);
    const next = draft('Next', [page.id]);
    const { batch } = store.write((ctx) =>
      insertPass(ctx, {
        id: mintId('Pass'),
        projectId,
        name: 'Polish',
        pageCap: 4,
        returnBranch: 'main',
        startSha: 'a'.repeat(40),
        copyId: null,
        copyState: 'gone',
        teardownCommand: null,
        teardownSha: null,
        branch: '10db/polish-abc123',
        baseBranch: 'main',
        repo: null,
        taskIds: [page.id],
      }),
    ).value;
    const ws = store.write((ctx) =>
      insertWorkstream(ctx, page.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }),
    ).value;
    walk(ws.id, [S.Cancelled]);
    store.write((ctx) => {
      leavePass(ctx, page.id);
    });

    store.write((ctx) => closeTask(ctx, page.id));
    // The pass goes on without the page, and ships a pull request that is not the page's.
    store.db
      .update(schema.batches)
      .set({
        state: BatchState.Shipped,
        prUrl: 'https://github.com/o/r/pull/9',
        prState: PullRequestState.Open,
      })
      .where(eq(schema.batches.id, batch.id))
      .run();

    const done = { status: TaskStatus.Done, boardStatus: BoardStatus.Done };
    expect(getTask(store.db, page.id)).toMatchObject(done);
    expect(listTasks(store.db, projectId).find((t) => t.id === page.id)).toMatchObject(done);
    // What waited on it is met without being released.
    const ready = { dependsOn: [page.id], boardStatus: BoardStatus.Ready };
    expect(getTask(store.db, next.id)).toMatchObject(ready);
    expect(listTasks(store.db, projectId).find((t) => t.id === next.id)).toMatchObject(ready);
    // Its goal counts it as merged, not as in review behind the pass's pull request.
    const merged = { status: GoalStatus.Done, progress: { merged: 1, inReview: 0 } };
    expect(goalDigest(store.db, goal.id, null)).toMatchObject(merged);
    expect(listGoalSummaries(store.db, projectId).goals[0]?.digest).toMatchObject(merged);
    // Nor does that pull request closing reopen it.
    store.db
      .update(schema.batches)
      .set({ prState: PullRequestState.Closed })
      .where(eq(schema.batches.id, batch.id))
      .run();
    expect(() => store.write((ctx) => reopenTask(ctx, page.id))).toThrow(ConflictError);

    const stopped = seedQueuedIn(projectId, 'Cancelled in Factory');
    walk(stopped.ws.id, [S.Cancelled]);
    expect(() => store.write((ctx) => closeTask(ctx, stopped.task.id))).toThrow(ConflictError);
  });
});

describe('a closed pull request', () => {
  it('says Close Task on the blocked task, and closing it takes the task off Blocked', () => {
    const { projectId, task, ws } = seedQueued('Refiled elsewhere');
    const { id } = store.write((ctx) =>
      insertBatch(ctx, { projectId, title: 'b', baseBranch: 'main' }),
    ).value;
    store.db
      .update(schema.workstreams)
      .set({ batchId: id })
      .where(eq(schema.workstreams.id, ws.id))
      .run();
    walk(ws.id, [S.Starting, S.Running, S.Verifying, S.Done]);
    store.db
      .update(schema.batches)
      .set({
        state: BatchState.Shipped,
        prUrl: 'https://github.com/o/r/pull/1248',
        prState: PullRequestState.Closed,
      })
      .where(eq(schema.batches.id, id))
      .run();
    store.db
      .update(schema.tasks)
      .set({ status: TaskStatus.Done })
      .where(eq(schema.tasks.id, task.id))
      .run();

    expect(getTask(store.db, task.id).blocked).toEqual({
      why: 'Its pull request was closed without merging',
      next: expect.stringContaining('Close Task') as string,
    });
    const closed = store.write((ctx) => closeTask(ctx, task.id)).value.task;
    expect(closed.boardStatus).not.toBe(BoardStatus.Blocked);
    expect(closed.blocked).toBeUndefined();
  });
});

describe('closeTask releasing dependents', () => {
  it("removes exactly the closed task's edges and tells each dependent", () => {
    const { projectId, task: e } = seedQueued('E');
    const draft = (title: string, dependsOn: TaskId[]) =>
      store.write((ctx) =>
        insertTask(ctx, projectId, { title, acceptanceCriteria: ['x'], areas: ['api'], dependsOn }),
      ).value;
    const a = seedQueuedIn(projectId, 'A', [e.id]);
    walk(a.ws.id, [S.Starting, S.Running, S.Failed]);
    const d = draft('D', []);
    const b = draft('B', [a.task.id]);
    const c = draft('C', [a.task.id, d.id]);

    expect(() => store.write((ctx) => closeTask(ctx, a.task.id))).toThrow(TaskHasDependentsError);

    const { value, events } = store.write((ctx) =>
      closeTask(ctx, a.task.id, { releaseDependents: true }),
    );

    expect(value.task.status).toBe(TaskStatus.Cancelled);
    expect(value.released.map((r) => r.id)).toEqual([b.id, c.id]);
    expect(store.db.select().from(schema.taskDeps).all()).toEqual([
      expect.objectContaining({ taskId: c.id, dependsOnId: d.id }),
    ]);
    expect(getTask(store.db, b.id).dependsOn).toEqual([]);
    expect(getTask(store.db, c.id).dependsOn).toEqual([d.id]);
    const changed = events
      .filter((ev) => ev.type === EventType.TaskChanged)
      .map((ev) => ev.entityId);
    expect(changed).toEqual(expect.arrayContaining([b.id, c.id, a.task.id]));

    // Closing it again answers it and finds no edge left to release.
    const again = store.write((ctx) => closeTask(ctx, a.task.id, { releaseDependents: true }));
    expect(again.value.released).toEqual([]);
  });
});
