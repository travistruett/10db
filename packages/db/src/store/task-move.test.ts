import { WorkspaceMode, type TaskId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertWorkstream } from './workstreams';
import type { Store } from './store';
import {
  getTask,
  insertTask,
  moveOpenTasks,
  openTasksToMove,
  patchTask,
  setTaskKeptWork,
} from './tasks';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

describe('moving the open tasks to the project default', () => {
  it('moves only the task that may move, and says why each other one stayed', () => {
    const project = seedProject(store, {
      delivery: 'pull_request',
      workspaceMode: WorkspaceMode.Worktree,
    });
    const add = (title: string): TaskId =>
      store.write((ctx) =>
        insertTask(ctx, project.id, {
          title,
          acceptanceCriteria: ['x'],
          areas: ['api'],
          workspaceMode: WorkspaceMode.Shared,
        }),
      ).value.id;
    const movable = add('movable');
    const byHand = add('by hand');
    store.write((ctx) => patchTask(ctx, byHand, { workspaceMode: WorkspaceMode.Shared }));
    const kept = add('kept work');
    store.write((ctx) => {
      setTaskKeptWork(ctx, kept, {
        keptSha: 'a'.repeat(40),
        keptBaseSha: 'b'.repeat(40),
        claims: [],
      });
    });
    const running = add('running');
    store.write((ctx) =>
      insertWorkstream(ctx, running, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
    );
    const joining = add('joining');
    const skip = (id: TaskId) => (id === joining ? 'a join is pending' : null);

    const preview = openTasksToMove(store.db, project.id, skip);
    expect(preview.moved).toEqual([movable]);
    expect(getTask(store.db, movable).workspaceMode).toBe(WorkspaceMode.Shared);

    const answer = store.write((ctx) => moveOpenTasks(ctx, project.id, skip)).value;
    expect(answer.moved).toEqual([movable]);
    expect(answer.stayed).toEqual([
      { taskId: byHand, reason: 'placed by hand' },
      { taskId: kept, reason: 'its work is in the folder' },
      { taskId: running, reason: 'running' },
      { taskId: joining, reason: 'a join is pending' },
    ]);
    expect(getTask(store.db, movable)).toMatchObject({
      workspaceMode: WorkspaceMode.Worktree,
      placementReason: null,
    });
    for (const id of [byHand, kept, running, joining])
      expect(getTask(store.db, id).workspaceMode).toBe(WorkspaceMode.Shared);
  });
});
