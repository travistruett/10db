import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  HoldCause,
  mintId,
  WorkstreamState,
  type TaskDto,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  dependencyWaits,
  getBatch,
  getWorkstream,
  getWorkstreamRow,
  insertSkipFollowUp,
  insertToolOp,
  listWorkstreams,
  patchTask,
  patchWorkstream,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { commitIn } from '../../test/delivery-worlds';
import { flagFailedRun, planAttach, SymptomKind } from '../inbox';
import { raiseHeldCard } from '../runner';
import { batchCardFields } from './batch-card';
import { leftOut } from './batch-members';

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

function inCopy(title: string): TaskDto {
  const task = h.addTask(title);
  h.store.write((w) => patchTask(w, task.id, { workspaceMode: 'worktree' }));
  return { ...task, workspaceMode: 'worktree' };
}

/** A batch of `titles` as separate runs, the first started and the rest joining it as follow-ups. */
async function batchOf(titles: readonly string[]): Promise<{
  batchId: WorkstreamDto['batchId'] & string;
  runs: WorkstreamDto[];
}> {
  const [first, ...rest] = titles.map(inCopy);
  if (!first) throw new Error('no titles');
  const started = h.starter.startTask(first.id);
  await h.jobs.idle();
  const [run] = listWorkstreams(h.store.db, { batchId: started.id });
  if (!run) throw new Error('no run');
  h.settle(run.id, 'DONE');
  for (const task of rest) {
    h.store.write((w) => {
      insertSkipFollowUp(w, {
        taskId: task.id,
        sourceWorkstreamId: run.id,
        sourceBatchId: started.id,
      });
    });
    h.starter.startBatch(h.project.id, { title: 'x', taskIds: [task.id], batchId: started.id });
    await h.jobs.idle();
  }
  return { batchId: started.id, runs: listWorkstreams(h.store.db, { batchId: started.id }) };
}

/** Records a commit as one the run made through the commit tool, and puts it on the batch's branch. */
async function commitOf(run: WorkstreamDto, path: string): Promise<void> {
  const batch = getBatch(h.store.db, run.batchId ?? mintId('Batch'));
  const sha = await commitIn(h, batch, path);
  h.state.write((w) => {
    insertToolOp(w, {
      workstreamId: run.id,
      sessionId: mintId('Session'),
      opId: `op-${path}`,
      tool: 'commit',
      result: { sha, alreadyCommitted: false },
    });
  });
}

/** Ends the run holding only its branch, on the one card it raises. */
function holdOnBranch(id: WorkstreamId): void {
  h.settle(id, 'RUNNING');
  h.state.write((w) => {
    const row = getWorkstreamRow(w.tx, id);
    const card = raiseHeldCard(w, row, 'its step needs a call 10db skipped');
    patchWorkstream(w, id, null, {
      nextAction: {
        kind: 'held',
        cause: HoldCause.Blocked,
        inboxId: card.id,
        providerSessionId: null,
      },
    });
  });
  h.settle(id, WorkstreamState.Held);
}

describe('a run held on its branch', () => {
  it('does not hold its batch: the batch ships with its commit reverted and its card still open', async () => {
    const { batchId, runs } = await batchOf(['Alpha', 'Beta']);
    const [a, b] = runs;
    if (!a || !b) throw new Error('two runs expected');
    await commitOf(a, 'src/alpha.txt');
    await commitOf(b, 'src/beta.txt');
    holdOnBranch(b.id);
    h.shipper.checkBatch(batchId);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batchId).state).toBe('SHIPPED');
    expect(existsSync(join(h.project.repoPath, 'src/alpha.txt'))).toBe(true);
    expect(existsSync(join(h.project.repoPath, 'src/beta.txt'))).toBe(false);
    const held = getWorkstream(h.store.db, b.id);
    expect(held.state).toBe('HELD');
    expect(leftOut(held)).toBe(true);
    expect(held.notice?.line).toContain('reverted');
    expect(h.only(h.cards()).title).toContain('A task stopped and is waiting on you');
  });

  it('is left out with a failed sibling by Ship without it, not refused as unfinished work', async () => {
    const { batchId, runs } = await batchOf(['Alpha', 'Beta', 'Gamma']);
    const [a, b, c] = runs;
    if (!a || !b || !c) throw new Error('three runs expected');
    await commitOf(a, 'src/alpha.txt');
    await commitOf(b, 'src/beta.txt');
    await commitOf(c, 'src/gamma.txt');
    h.settle(b.id, 'FAILED');
    h.state.write((w) => {
      flagFailedRun(
        w,
        { id: b.id, taskId: b.taskId, projectId: h.project.id, batchId },
        { body: 'The gate failed', ...batchCardFields({ id: b.id, batchId }) },
      );
    });
    holdOnBranch(c.id);
    h.shipper.checkBatch(batchId);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batchId).state).toBe('OPEN');

    h.shipper.shipWithout(batchId, b.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batchId).state).toBe('SHIPPED');
    expect(existsSync(join(h.project.repoPath, 'src/alpha.txt'))).toBe(true);
    expect(existsSync(join(h.project.repoPath, 'src/beta.txt'))).toBe(false);
    expect(existsSync(join(h.project.repoPath, 'src/gamma.txt'))).toBe(false);
    expect(getWorkstream(h.store.db, c.id).state).toBe('HELD');
    expect(h.cards().map((card) => card.title)).toContain(
      'A task stopped and is waiting on you. What should it do?',
    );
  });

  it('is left out first by Ship anyway, which still ships the failed run, and by a plain ship', async () => {
    const { batchId, runs } = await batchOf(['Alpha', 'Beta', 'Gamma']);
    const [a, b, c] = runs;
    if (!a || !b || !c) throw new Error('three runs expected');
    await commitOf(a, 'src/alpha.txt');
    await commitOf(b, 'src/beta.txt');
    await commitOf(c, 'src/gamma.txt');
    h.settle(b.id, 'FAILED');
    holdOnBranch(c.id);

    h.shipper.shipAnyway(batchId);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batchId).state).toBe('SHIPPED');
    expect(existsSync(join(h.project.repoPath, 'src/beta.txt'))).toBe(true);
    expect(existsSync(join(h.project.repoPath, 'src/gamma.txt'))).toBe(false);
    expect(getWorkstream(h.store.db, c.id).state).toBe('HELD');
  });

  it('is not shipped with its commits by the API ship of an open batch', async () => {
    const { batchId, runs } = await batchOf(['Alpha', 'Beta']);
    const [a, b] = runs;
    if (!a || !b) throw new Error('two runs expected');
    await commitOf(a, 'src/alpha.txt');
    await commitOf(b, 'src/beta.txt');
    holdOnBranch(b.id);

    h.shipper.ship(batchId);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batchId).state).toBe('SHIPPED');
    expect(existsSync(join(h.project.repoPath, 'src/beta.txt'))).toBe(false);
  });

  it('is waited on by its dependents through its one card, which their stall attaches to', async () => {
    const alpha = inCopy('Alpha');
    const started = h.starter.startTask(alpha.id);
    await h.jobs.idle();
    const [a] = listWorkstreams(h.store.db, { batchId: started.id });
    if (!a) throw new Error('a run expected');
    const dependent = h.addTask('After', { dependsOn: [a.taskId] });
    holdOnBranch(a.id);

    const [wait] = dependencyWaits(h.store.db, dependent.id);
    const card = h.only(h.cards());
    expect(wait?.heldOn).toBe(card.id);
    const plan = planAttach(h.store.db, h.project.id, {
      kind: SymptomKind.Stuck,
      foldKey: 'stall:run:after',
      line: 'After',
      dependencyRunId: a.id,
    });
    expect(plan?.cardId).toBe(card.id);
  });
});
