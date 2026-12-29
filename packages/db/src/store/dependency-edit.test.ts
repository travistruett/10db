import { TaskStatus, WorkstreamState as S, mintId, type TaskId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertBatch } from './batches';
import { holdForMerge } from './merge-waits';
import type { Store } from './store';
import { cancelTask, closeTask, getTask, patchTask, setTaskStatus } from './tasks';
import { createTestStore, openBatch, seedProject, seedTask } from './test-support';
import { insertWorkstream, transitionWorkstream } from './workstreams';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;

function project() {
  const { id } = seedProject(store, { delivery: 'pull_request', workspaceMode: 'worktree' });
  const task = (title: string, dependsOn: TaskId[] = []) =>
    seedTask(store, id, title, dependsOn).id;
  const batch = openBatch(store, id, `batch-${id}`);
  const run = (taskId: TaskId, ...to: S[]) => {
    const ws = store.write((ctx) => insertWorkstream(ctx, taskId, { batchId: batch, first })).value;
    for (const state of to)
      store.write((ctx) => transitionWorkstream(ctx, ws.id, { to: state, fence: null }));
  };
  return { id, task, run };
}

const waitsOn = (taskId: TaskId) => [...getTask(store.db, taskId).dependsOn].sort();
const edit = (taskId: TaskId, dependsOn: TaskId[]) =>
  store.write((ctx) => patchTask(ctx, taskId, { dependsOn }));

describe('what a task waits on, edited', () => {
  it('replaces the list, and clears it, for a task whose runs have all ended', () => {
    const { task, run } = project();
    const [a, b] = [task('A'), task('B')];
    const waiting = task('W', [a]);

    edit(waiting, [b]);
    expect(waitsOn(waiting)).toEqual([b]);

    run(waiting, S.Cancelled);
    edit(waiting, [a, b, a]);
    expect(waitsOn(waiting)).toEqual([a, b].sort());

    edit(waiting, []);
    expect(waitsOn(waiting)).toEqual([]);
  });

  it('refuses in plain words and leaves the task as it was', () => {
    const { task, run } = project();
    const a = task('A');
    const waiting = task('W', [a]);
    const behind = task('X', [waiting]);
    const further = task('Y', [behind]);
    const elsewhere = project().task('Elsewhere');
    const removed = task('Removed');
    store.write((ctx) => cancelTask(ctx, removed));
    const running = task('Running');
    run(running, S.Starting, S.Running);
    const finished = task('Finished');
    run(finished, S.Starting, S.Running, S.Failed);
    store.write((ctx) => closeTask(ctx, finished));
    const refused = (taskId: TaskId, dependsOn: TaskId[], why: RegExp) => {
      const before = getTask(store.db, taskId);
      expect(() =>
        // The title would change too if the list were checked after the row was written.
        store.write((ctx) => patchTask(ctx, taskId, { title: 'Renamed', dependsOn })),
      ).toThrow(why);
      expect(getTask(store.db, taskId)).toEqual(before);
    };

    refused(waiting, [waiting], /can't wait on itself/);
    refused(waiting, [behind], /circle/);
    refused(waiting, [further], /circle/);
    refused(waiting, [mintId('Task')], /There is no task/);
    refused(waiting, [elsewhere], /another project/);
    refused(waiting, [removed], /was removed/);
    refused(running, [a], /cancel its run first/);
    refused(finished, [a], /removed task/);
    const done = task('Done');
    run(done, S.Starting, S.Running, S.Verifying, S.Done);
    store.write((ctx) => {
      setTaskStatus(ctx, done, TaskStatus.Done);
    });
    refused(done, [a], /is finished/);
    expect(waitsOn(waiting)).toEqual([a]);
  });

  it('removes an unstarted task beside a batch that waits for a merge', () => {
    const { id, task } = project();
    const unstarted = task('A');
    const held = store.write((ctx) => {
      const batch = insertBatch(ctx, {
        projectId: id,
        title: 'held',
        baseBranch: 'main',
        worktreePath: '/tmp/held',
      });
      return batch.id;
    }).value;
    store.write((ctx) => {
      holdForMerge(ctx, held);
    });

    store.write((ctx) => cancelTask(ctx, unstarted));
    expect(getTask(store.db, unstarted).status).toBe('cancelled');

    // A batch whose cut is under way still refuses.
    const another = task('B');
    store.write((ctx) => {
      insertBatch(ctx, {
        projectId: id,
        title: 'cutting',
        baseBranch: 'main',
        worktreePath: '/tmp/cutting',
      });
    });
    expect(() => store.write((ctx) => cancelTask(ctx, another))).toThrow(/is being cut/);
  });
});
