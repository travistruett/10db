import { mintId, type BatchId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertBatch } from './batches';
import { copyIdOf } from './local-copies';
import {
  getPullRequestCopy,
  insertPullRequestCopy,
  reopenPullRequestCopy,
  retirePullRequestCopy,
} from './pull-request-copies';
import type { Store } from './store';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

/** A batch id whose copy's name would match the other's under the same title. */
function namesake(of: BatchId): BatchId {
  const suffix = copyIdOf(of).slice(0, 4);
  let id = mintId('Batch');
  while (copyIdOf(id).slice(0, 4) !== suffix) id = mintId('Batch');
  return id;
}

describe('reopenPullRequestCopy', () => {
  it('takes a new name only when a live copy has taken its own meanwhile', () => {
    const project = seedProject(store);
    const open = (id: BatchId) =>
      store.write((ctx) => {
        const title = 'Add search';
        const worktreePath = `/tmp/${id}`;
        insertBatch(ctx, { id, projectId: project.id, title, baseBranch: 'main', worktreePath });
        insertPullRequestCopy(ctx, {
          batchId: id,
          projectId: project.id,
          title,
          teardownCommand: 'true',
        });
      });
    const nameOf = (id: BatchId) => getPullRequestCopy(store.db, id)?.copyName;
    const reopen = (id: BatchId) => {
      store.write((ctx) => {
        retirePullRequestCopy(ctx, id);
      });
      return () =>
        store.write((ctx) => {
          reopenPullRequestCopy(ctx, id);
        });
    };

    const first = mintId('Batch');
    open(first);
    const name = nameOf(first);
    reopen(first)();
    expect(nameOf(first)).toBe(name);

    const again = reopen(first);
    const second = namesake(first);
    open(second);
    expect(nameOf(second)).toBe(name);
    again();

    expect(nameOf(first)).not.toBe(name);
    expect(getPullRequestCopy(store.db, first)).toMatchObject({
      copyId: copyIdOf(first),
      retiredAt: null,
    });
  });
});
