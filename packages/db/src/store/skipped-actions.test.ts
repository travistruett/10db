import { SkipKind, SkipSource } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertBatch } from './batches';
import { insertPullRequestCopy } from './pull-request-copies';
import { listDoubtSkips, recordSkip } from './skipped-actions';
import type { Store } from './store';
import { createTestStore, seedProject } from './test-support';
import { insertTask } from './tasks';
import { insertWorkstream } from './workstreams';

let store: Store;
let close: () => void;
beforeEach(() => {
  ({ store, close } = createTestStore());
});
afterEach(() => {
  close();
});

describe('listDoubtSkips', () => {
  it('counts a skip in a pull-request copy as in a copy, as a local copy is', () => {
    const project = seedProject(store);
    const workstreamId = store.write((ctx) => {
      const batch = insertBatch(ctx, {
        projectId: project.id,
        title: 'Accounts table',
        baseBranch: 'build',
        worktreePath: '/tmp/copy',
      });
      insertPullRequestCopy(ctx, {
        batchId: batch.id,
        projectId: project.id,
        title: 'Accounts table',
        teardownCommand: 'make copy-teardown',
      });
      const task = insertTask(ctx, project.id, {
        title: 'Tap target',
        description: '',
        acceptanceCriteria: ['x'],
        areas: ['ui'],
      });
      const run = insertWorkstream(ctx, task.id, {
        batchId: batch.id,
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      recordSkip(ctx, {
        workstreamId: run.id,
        sessionId: null,
        toolName: 'Bash',
        toolUseId: 'tu-1',
        callKey: 'ck-1',
        summary: 'make test-frontend-e2e',
        kind: SkipKind.Classifier,
        limit: null,
        reason: "10db's judge wasn't sure",
        source: SkipSource.TendbJudge,
        programKey: 'make test-frontend-e2e',
      });
      return run.id;
    }).value;
    const listed = listDoubtSkips(store.db, project.id, '2000-01-01T00:00:00.000Z');
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ workstreamId, inCopy: true });
  });
});
