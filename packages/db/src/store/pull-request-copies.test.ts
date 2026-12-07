import {
  JudgeDecision,
  JudgeOutcome,
  mintId,
  SkipKind,
  SkipSource,
  type BatchId,
  type ProjectId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertBatch } from './batches';
import { insertJudgeCall, listUnclearLimitCalls } from './judge-calls';
import { copyIdOf } from './local-copies';
import {
  getPullRequestCopy,
  insertPullRequestCopy,
  reopenPullRequestCopy,
  retirePullRequestCopy,
} from './pull-request-copies';
import { listDoubtSkips, recordSkip } from './skipped-actions';
import type { Store } from './store';
import { insertTask } from './tasks';
import { createTestStore, seedProject } from './test-support';
import { insertWorkstream } from './workstreams';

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

/** A worktree batch with its pull-request copy row. */
function openCopy(projectId: ProjectId, id: BatchId): void {
  store.write((ctx) => {
    const title = 'Add search';
    const worktreePath = `/tmp/${id}`;
    insertBatch(ctx, { id, projectId, title, baseBranch: 'main', worktreePath });
    insertPullRequestCopy(ctx, { batchId: id, projectId, title, teardownCommand: 'true' });
  });
}

describe('a run in a pull-request copy', () => {
  it('is listed as in a copy by both precedent reads, and one with no batch is not', () => {
    const project = seedProject(store);
    const batchId = mintId('Batch');
    openCopy(project.id, batchId);
    store.write((ctx) => {
      // A finished run's calls are still the copy's once it is retired.
      retirePullRequestCopy(ctx, batchId);
    });
    const run = (batch: BatchId | undefined) =>
      store.write((ctx) => {
        const task = insertTask(ctx, project.id, {
          title: 'T',
          acceptanceCriteria: ['x'],
          areas: ['api'],
        });
        const { id } = insertWorkstream(ctx, task.id, {
          ...(batch === undefined ? {} : { batchId: batch }),
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
        insertJudgeCall(ctx, {
          decision: JudgeDecision.CrossesLimit,
          model: 'm',
          state: '{}',
          question: 'q',
          answer: 'unsure',
          confidence: null,
          probabilities: null,
          outcome: JudgeOutcome.Shadow,
          latencyMs: 1,
          costUsd: null,
          workstreamId: id,
          taskId: null,
          programKey: 'rm',
        });
        recordSkip(ctx, {
          workstreamId: id,
          sessionId: null,
          toolName: 'Bash',
          toolUseId: null,
          callKey: null,
          summary: 'rm -rf build',
          kind: SkipKind.Classifier,
          limit: null,
          reason: 'unsure',
          source: SkipSource.TendbJudge,
          programKey: 'rm',
        });
        return id;
      }).value;
    const scopes = new Map([
      [run(batchId), true],
      [run(undefined), false],
    ]);

    const since = '2000-01-01T00:00:00.000Z';
    for (const list of [listUnclearLimitCalls, listDoubtSkips]) {
      const listed = list(store.db, project.id, since);
      expect(new Map(listed.map((row) => [row.workstreamId, row.inCopy]))).toEqual(scopes);
    }
  });
});

describe('reopenPullRequestCopy', () => {
  it('takes a new name only when a live copy has taken its own meanwhile', () => {
    const project = seedProject(store);
    const open = (id: BatchId) => {
      openCopy(project.id, id);
    };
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
