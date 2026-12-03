import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getBatch,
  getLocalCopy,
  insertSkipFollowUp,
  listWorkstreams,
  patchTask,
  transitionBatch,
} from '@10db/db';
import { COPY_NEEDS_REVIEW, WorkstreamState, type TaskDto } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness(
    {
      delivery: 'local',
      localCopies: true,
      copyTeardownCommand: 'true',
      defaultRigor: 'standard',
    },
    { trigger: false },
  );
});
afterEach(() => {
  h.close();
});

/** A task the builder placed in a separate copy once it existed, as the placement control does. */
function inCopy(title: string): TaskDto {
  const task = h.addTask(title);
  h.store.write((w) => patchTask(w, task.id, { workspaceMode: 'worktree' }));
  return { ...task, workspaceMode: 'worktree' };
}

describe('a local project with a separate copy', () => {
  it('takes a fix task into its failed copy batch and reopens it, joins only a follow-up while open, and refuses any other batch start', async () => {
    const first = inCopy('Alpha');
    const batch = h.starter.startTask(first.id);
    await h.jobs.idle();
    const [run] = listWorkstreams(h.store.db, { batchId: batch.id });
    if (!run) throw new Error('no workstream');
    h.settle(run.id, WorkstreamState.Done);

    // While the copy is open only a follow-up of a member's run joins; any other task waits for a failure.
    const unrelated = inCopy('Unrelated');
    expect(() =>
      h.starter.startBatch(h.project.id, {
        title: 'x',
        taskIds: [unrelated.id],
        batchId: batch.id,
      }),
    ).toThrow(/only after it fails/);
    const followUp = inCopy('Alpha follow-up');
    h.store.write((w) => {
      insertSkipFollowUp(w, {
        taskId: followUp.id,
        sourceWorkstreamId: run.id,
        sourceBatchId: batch.id,
      });
    });
    expect(() =>
      h.starter.startBatch(h.project.id, { title: 'x', taskIds: [followUp.id], batchId: batch.id }),
    ).not.toThrow();
    await h.jobs.idle();
    expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.taskId)).toContain(
      followUp.id,
    );
    h.store.write((w) =>
      transitionBatch(w, batch.id, {
        to: 'FAILED',
        patch: { failure: 'gate_failed' },
        reason: 'test',
      }),
    );

    const fix = inCopy('Alpha fix');
    expect(() => h.starter.startBatch(h.project.id, { title: 'x', taskIds: [fix.id] })).toThrow(
      /delivers locally/,
    );
    // A fix task whose process runs no review would land the copy unreviewed.
    const light = inCopy('Alpha light fix');
    h.store.write((w) => patchTask(w, light.id, { rigor: 'light' }));
    expect(() =>
      h.starter.startBatch(h.project.id, { title: 'x', taskIds: [light.id], batchId: batch.id }),
    ).toThrow(COPY_NEEDS_REVIEW);
    expect(() =>
      h.starter.startBatch(h.project.id, { title: 'x', taskIds: [fix.id], batchId: batch.id }),
    ).not.toThrow();
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id).state).toBe('OPEN');
    expect(listWorkstreams(h.store.db, { batchId: batch.id }).map((w) => w.taskId)).toContain(
      fix.id,
    );
    expect(getLocalCopy(h.store.db, batch.id)).toMatchObject({ step: 'open', attempt: 0 });
  });

  it('files a fix task into the copy batch when its landing gate fails on its own change, and lands nothing', async () => {
    h.close();
    h = createDeliveryHarness(
      {
        delivery: 'local',
        localCopies: true,
        copyTeardownCommand: 'true',
        defaultRigor: 'standard',
        gateCommand: "echo 'src/api/alpha.txt:1:1: E501 line too long'; exit 1",
      },
      { trigger: false },
    );
    const task = inCopy('Alpha');
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    const copy = getBatch(h.store.db, batch.id).worktreePath;
    if (copy === null) throw new Error('no copy');
    mkdirSync(join(copy, 'src/api'), { recursive: true });
    writeFileSync(join(copy, 'src/api/alpha.txt'), 'alpha\n');
    h.gitAt(copy, 'add', 'src/api/alpha.txt');
    h.gitAt(copy, 'commit', '-q', '-m', 'Add alpha');
    const main = h.git$('rev-parse', 'HEAD');
    const [run] = listWorkstreams(h.store.db, { batchId: batch.id });
    if (!run) throw new Error('no workstream');
    h.settle(run.id, WorkstreamState.Done);

    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'OPEN', failure: null });
    expect(h.cards()).toEqual([]);
    const fix = h.only(
      listWorkstreams(h.store.db, { batchId: batch.id }).filter((ws) => ws.id !== run.id),
    );
    expect(fix.state).toBe('QUEUED');
    expect(getLocalCopy(h.store.db, batch.id)).toMatchObject({ step: 'open' });
    expect(h.git$('rev-parse', 'HEAD')).toBe(main);
  });
});
