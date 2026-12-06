import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkstreamState, type TaskDto } from '@10db/contracts';
import {
  getBatch,
  getTask,
  getWorkstream,
  getWorkstreamRow,
  insertGoal,
  patchTask,
  listWorkstreams,
  patchWorkstream,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { raiseHeldCard, requeueHeld } from './branch-hold';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
afterEach(() => {
  h.close();
});

/** A task whose only run is HELD on its card in a batch that has shipped. */
async function heldInShippedBatch(task: TaskDto = h.addTask('Alpha')) {
  const first = h.starter.startTask(task.id);
  await h.jobs.idle();
  const [run] = listWorkstreams(h.store.db, { batchId: first.id });
  if (!run) throw new Error('no run');
  h.state.write((ctx) => {
    const card = raiseHeldCard(ctx, getWorkstreamRow(ctx.tx, run.id), 'It needs the network.');
    transitionWorkstream(ctx, run.id, {
      to: WorkstreamState.Held,
      fence: null,
      patch: {
        nextAction: {
          kind: 'held',
          cause: 'blocked',
          inboxId: card.id,
          providerSessionId: 'old',
        },
      },
      reason: 'the step reported it was blocked',
    });
    transitionBatch(ctx, first.id, { to: 'SHIPPING' });
    transitionBatch(ctx, first.id, { to: 'SHIPPED' });
  });

  return { first, run };
}

// Value: protects=a held run whose batch has shipped is carried into a new batch as one run: the held
// run ends only in the write that inserts its successor, which has the steps and the send-back count and
// never the old provider session; fails_when=the held run is cancelled before the new one exists, the
// old session is resumed in a new worktree, or the carried run loses its place or its attempts;
// why_new=core: recovery and worktrees of a held run; no_claim=a carry through a join or a revert note.
describe('carrying a held run into a new batch', () => {
  it('ends the held run in the write that inserts its successor', async () => {
    const { first, run } = await heldInShippedBatch();
    const failures: unknown[] = [];
    const after = h.state.write((ctx) =>
      requeueHeld(
        {
          starter: h.starter,
          onLaneFreed: () => undefined,
          onCarryFailed: (_id, error) => failures.push(error),
        },
        ctx,
        run.id,
        { kind: 'resume', providerSessionId: 'old', reason: 'the builder approved' },
        'the builder approved the skipped calls',
        2,
      ),
    );
    // The answer's write leaves the run held: nothing is cancelled before the new run exists.
    expect(getWorkstream(h.store.db, run.id).state).toBe(WorkstreamState.Held);
    after();
    await h.jobs.idle();

    expect(failures).toEqual([]);
    expect(getWorkstream(h.store.db, run.id).state).toBe(WorkstreamState.Cancelled);
    const carried = getWorkstream(
      h.store.db,
      getTask(h.store.db, run.taskId).workstreamId ?? run.id,
    );
    expect(carried.id).not.toBe(run.id);
    expect(carried.batchId).not.toBe(first.id);
    expect(getBatch(h.store.db, carried.batchId ?? first.id).state).toBe('OPEN');
    expect(carried.attempt).toBe(2);
    expect(carried.steps.map((s) => s.role)).toEqual(run.steps.map((s) => s.role));
    expect(carried.nextAction).toEqual({ kind: 'start' });
  });

  it('raises its card again when the join it was queued in is stopped before it wrote the run', async () => {
    const made = h.state.write((w) =>
      insertGoal(w, h.project.id, {
        brief: {
          title: 'The goal',
          objective: 'ship it',
          criteria: [],
          people: [],
          tasks: ['a', 'b'].map((key) => ({
            key,
            title: key.toUpperCase(),
            why: '',
            description: '',
            criteria: ['it works'],
            areas: ['api'],
            depends_on: [],
          })),
        },
      }),
    );
    const [a, b] = h.state.write((w) =>
      ['a', 'b'].map((key) => {
        const id = made.taskIds.get(key);
        if (!id) throw new Error(`no goal task ${key}`);
        return patchTask(w, id, { rigor: 'light' });
      }),
    );
    if (!a || !b) throw new Error('no goal tasks');
    const { run } = await heldInShippedBatch(b);
    // The goal's own batch is open, so the carried task joins it in a job.
    h.starter.startTask(a.id);
    await h.jobs.idle();
    const failures: unknown[] = [];
    const after = h.state.write((ctx) =>
      requeueHeld(
        {
          starter: h.starter,
          onLaneFreed: () => undefined,
          onCarryFailed: (_id, error) => failures.push(error),
        },
        ctx,
        run.id,
        { kind: 'start' },
        'the builder approved the skipped calls',
      ),
    );
    after();
    // The shutdown reaches the queued join before it writes anything.
    await h.jobs.stop();
    expect(failures).toHaveLength(1);
    expect(getWorkstream(h.store.db, run.id).state).toBe(WorkstreamState.Held);
  });

  // Value: protects=a plan answer's step move reaches a held plan run only when the run moves; fails_when=an
  // answer whose carry did not start (a failure, or a restart before it) leaves the held row already on Build,
  // so the next Approve skips Build; why_new=escaped bug: review round 1 of the plan-approval hold;
  // no_claim=the in-place path or the send-back note.
  it('leaves a held plan run on its plan step until its carry starts', async () => {
    const first = h.starter.startTask(h.addTask('Beta').id);
    await h.jobs.idle();
    const [run] = listWorkstreams(h.store.db, { batchId: first.id });
    const step = run?.steps[0];
    if (!run || !step) throw new Error('no run');
    const planned: typeof run.steps = [
      { ...step, role: 'plan', status: 'done' },
      { ...step, role: 'implement', status: 'pending' },
    ];
    const building = planned.map((x, i) => (i === 1 ? { ...x, status: 'running' as const } : x));
    h.state.write((ctx) => {
      const card = raiseHeldCard(ctx, getWorkstreamRow(ctx.tx, run.id), 'The plan is ready.');
      transitionWorkstream(ctx, run.id, {
        to: WorkstreamState.Held,
        fence: null,
        patch: { nextAction: { kind: 'plan_approval', inboxId: card.id } },
        reason: 'waiting on its branch for the builder to approve the plan',
      });
      patchWorkstream(ctx, run.id, null, { steps: planned, stepIndex: 0 });
      transitionBatch(ctx, first.id, { to: 'SHIPPING' });
      transitionBatch(ctx, first.id, { to: 'SHIPPED' });
    });
    const approve = () =>
      h.state.write((ctx) =>
        requeueHeld(
          { starter: h.starter, onLaneFreed: () => undefined, onCarryFailed: () => undefined },
          ctx,
          run.id,
          { kind: 'start' },
          'the builder approved the plan',
          0,
          { steps: building, stepIndex: 1 },
        ),
      );

    // The first answer commits and its carry never starts (a restart, or startTask throwing).
    approve();
    expect(getWorkstream(h.store.db, run.id)).toMatchObject({ state: 'HELD', stepIndex: 0 });

    // The next answer carries the run on at Build.
    approve()();
    await h.jobs.idle();
    const carried = getWorkstream(
      h.store.db,
      getTask(h.store.db, run.taskId).workstreamId ?? run.id,
    );
    expect(carried.id).not.toBe(run.id);
    expect(carried.stepIndex).toBe(1);
  });

  // Value: protects=a held run whose batch failed while it was still in it stays in that batch, with its
  // commits on the batch's branch, when the builder answers its card; fails_when=the run is carried into
  // a new batch from the base without its commits, leaving them on the old branch for a Retry to ship;
  // why_new=escaped bug: review of the held-run carry; no_claim=the scheduler's wait line or the Retry itself.
  it('keeps a held run in its failed batch, queued, when the builder answers', async () => {
    const first = h.starter.startTask(h.addTask('Gamma').id);
    await h.jobs.idle();
    const [run] = listWorkstreams(h.store.db, { batchId: first.id });
    if (!run) throw new Error('no run');
    h.state.write((ctx) => {
      const card = raiseHeldCard(ctx, getWorkstreamRow(ctx.tx, run.id), 'It needs the network.');
      transitionWorkstream(ctx, run.id, {
        to: WorkstreamState.Held,
        fence: null,
        patch: {
          nextAction: {
            kind: 'held',
            cause: 'blocked',
            inboxId: card.id,
            providerSessionId: 'old',
          },
        },
        reason: 'the step reported it was blocked',
      });
      transitionBatch(ctx, first.id, { to: 'FAILED' });
    });

    h.state.write((ctx) =>
      requeueHeld(
        { starter: h.starter, onLaneFreed: () => undefined, onCarryFailed: () => undefined },
        ctx,
        run.id,
        { kind: 'start' },
        'the builder approved the skipped calls',
      ),
    )();
    await h.jobs.idle();

    expect(getWorkstream(h.store.db, run.id)).toMatchObject({
      state: WorkstreamState.Queued,
      batchId: first.id,
    });
    expect(listWorkstreams(h.store.db, { batchId: first.id })).toHaveLength(1);
    expect(getTask(h.store.db, run.taskId).workstreamId).toBe(run.id);
    expect(getBatch(h.store.db, first.id).state).toBe('FAILED');
  });
});
