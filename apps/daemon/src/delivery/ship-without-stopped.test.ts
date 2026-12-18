import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  mintId,
  Verdict,
  WorkstreamFailure,
  type TaskDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getBatch,
  getWorkstream,
  insertSkipFollowUp,
  insertToolOp,
  listWorkstreams,
  patchTask,
  patchWorkstream,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { commitIn } from '../../test/delivery-worlds';
import { flagFailedRun } from '../inbox';
import { silentLogger } from '../log';
import { batchCardFields } from './batch-card';
import { settleLeftOutByReviewCards } from './left-out-by-review';
import { runSecondReviews } from './second-review';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness(
    { delivery: 'local', localCopies: true, copyTeardownCommand: 'true', defaultRigor: 'standard' },
    { trigger: false },
  );
});
afterEach(() => {
  h.close();
});

function inCopy(title: string, dependsOn: TaskDto['id'][] = []): TaskDto {
  const task = h.addTask(title, { dependsOn });
  h.store.write((w) => patchTask(w, task.id, { workspaceMode: 'worktree' }));
  return { ...task, workspaceMode: 'worktree' };
}

/** Records a commit as one the run made through the commit tool. */
function recordCommit(workstreamId: WorkstreamId, path: string, sha: string): void {
  h.state.write((w) => {
    insertToolOp(w, {
      workstreamId,
      sessionId: mintId('Session'),
      opId: `op-${path}`,
      tool: 'commit',
      result: { sha, alreadyCommitted: false },
    });
  });
}

describe('a batch whose last run was stopped by its review', () => {
  it('ships without that run on its own: the copy lands the finished work, and the stopped run keeps a card with no Ship anyway', async () => {
    const alpha = inCopy('Alpha');
    const started = h.starter.startTask(alpha.id);
    await h.jobs.idle();
    const [first] = listWorkstreams(h.store.db, { batchId: started.id });
    if (!first) throw new Error('no run');
    h.settle(first.id, 'DONE');
    const beta = inCopy('Beta');
    // A follow-up of a member's run is what joins an open copy.
    h.store.write((w) => {
      insertSkipFollowUp(w, {
        taskId: beta.id,
        sourceWorkstreamId: first.id,
        sourceBatchId: started.id,
      });
    });
    h.starter.startBatch(h.project.id, { title: 'x', taskIds: [beta.id], batchId: started.id });
    await h.jobs.idle();
    const batch = getBatch(h.store.db, started.id);
    const [a, b] = listWorkstreams(h.store.db, { batchId: batch.id });
    if (!a || !b) throw new Error('two runs expected');
    recordCommit(a.id, 'src/alpha.txt', await commitIn(h, batch, 'src/alpha.txt'));
    recordCommit(b.id, 'src/beta.txt', await commitIn(h, batch, 'src/beta.txt'));
    h.settle(b.id, 'FAILED');
    h.state.write((w) => {
      patchWorkstream(w, b.id, null, { failureKind: WorkstreamFailure.RejectedAtLimit });
    });
    // The second review is asked for. A retry that never ran leaves the first rejection the newest, so the
    // batch keeps waiting.
    runSecondReviews(
      {
        state: h.state,
        retryForReview: () => undefined,
        raiseCard: () => undefined,
        log: silentLogger,
      },
      batch.id,
    );
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).state).toBe('OPEN');

    // The review ran again and rejected the work again: the run's card is the one the runner raises.
    const rejectedAt = new Date(Date.now() + 60_000).toISOString();
    h.state.write((w) => {
      const run = getWorkstream(w.tx, b.id);
      patchWorkstream(w, b.id, null, {
        steps: run.steps.map((step, i) =>
          i === run.stepIndex
            ? {
                ...step,
                result: {
                  summary: '1. src/beta.txt:1 The empty state has no test.',
                  verdict: Verdict.Reject,
                  sessionId: mintId('Session'),
                  at: rejectedAt,
                },
              }
            : step,
        ),
      });
      const fields = batchCardFields({ id: b.id, batchId: batch.id });
      flagFailedRun(
        w,
        { id: b.id, taskId: b.taskId, projectId: h.project.id, batchId: batch.id },
        { body: 'The review rejected the work', ...fields },
      );
    });
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id).state).toBe('SHIPPED');
    expect(existsSync(join(h.project.repoPath, 'src/alpha.txt'))).toBe(true);
    expect(existsSync(join(h.project.repoPath, 'src/beta.txt'))).toBe(false);
    const kept = h.only(h.cards());
    expect(kept.options.map((o) => o.label)).not.toContain('Ship anyway');
    expect(kept.options.map((o) => o.label)).not.toContain('Ship without it');
    expect(kept.body).toContain('shipping without this run');

    // Once it has shipped, the card says so and no longer offers Retry, which a shipped batch refuses.
    h.state.write((w) => {
      settleLeftOutByReviewCards(w, batch.id);
    });
    const after = h.only(h.cards());
    expect(after.body).toContain('shipped without this run');
    expect(after.options.map((o) => o.label)).not.toContain('Retry');
  });
});
