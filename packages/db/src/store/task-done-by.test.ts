import { BoardStatus, ConflictError, TaskStatus, WorkstreamState as S } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Store } from './store';
import { markTaskDoneByPullRequest, setMaybeDoneBy } from './task-done-by';
import {
  closeTask,
  dependenciesDone,
  getTask,
  listTaskWindowPlaces,
  listTasks,
  reopenTask,
} from './tasks';
import { createTestStore, openBatch, seedProject, seedTask } from './test-support';
import { insertWorkstream, transitionWorkstream } from './workstreams';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

const PR = 'https://github.com/o/r/pull/7';

describe('a task done by a pull request 10db did not open', () => {
  it('is Done everywhere, though its own run never shipped, and releases what waited on it', () => {
    const project = seedProject(store, { delivery: 'pull_request', workspaceMode: 'worktree' });
    const task = seedTask(store, project.id, 'A');
    const waiting = seedTask(store, project.id, 'B', [task.id]);
    const batchId = openBatch(store, project.id, 'own');
    const run = store.write((ctx) =>
      insertWorkstream(ctx, task.id, {
        batchId,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }),
    ).value;
    store.write((ctx) => {
      setMaybeDoneBy(ctx, task.id, { url: PR, title: 'feat: the same work' });
    });
    expect(getTask(store.db, task.id).maybeDoneBy).toEqual({
      url: PR,
      title: 'feat: the same work',
    });

    store.write((ctx) => markTaskDoneByPullRequest(ctx, task.id, PR));
    store.write((ctx) => {
      transitionWorkstream(ctx, run.id, { to: S.Cancelled, fence: null });
    });

    const done = getTask(store.db, task.id);
    expect(done).toMatchObject({
      status: TaskStatus.Done,
      boardStatus: BoardStatus.Done,
      doneByPr: PR,
    });
    expect(done.maybeDoneBy).toBeUndefined();
    expect(dependenciesDone(store.db, waiting.id)).toBe(true);
    const listed = listTasks(store.db, project.id);
    expect(listed.find((t) => t.id === task.id)).toEqual(done);
    expect(listed.find((t) => t.id === waiting.id)?.boardStatus).toBe(BoardStatus.Ready);
    expect(listTaskWindowPlaces(store.db, project.id).find((p) => p.id === task.id)?.settled).toBe(
      true,
    );
  });

  it('is marked only while it is open, and saying the same again changes nothing', () => {
    const project = seedProject(store);
    const task = seedTask(store, project.id, 'A');
    const mark = (url: string) =>
      store.write((ctx) => markTaskDoneByPullRequest(ctx, task.id, url));
    mark(PR);
    expect(mark(PR).events).toEqual([]);
    expect(() => mark('https://github.com/o/r/pull/8')).toThrow(ConflictError);
    expect(() => store.write((ctx) => closeTask(ctx, task.id))).toThrow(ConflictError);

    // A wrong mark is taken back by opening the task again.
    const reopened = store.write((ctx) => reopenTask(ctx, task.id)).value;
    expect(reopened).toMatchObject({ status: TaskStatus.Open, boardStatus: BoardStatus.Ready });
    expect(reopened.doneByPr).toBeUndefined();
  });
});
