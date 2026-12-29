import {
  BatchState,
  CopyStep,
  mintId,
  WorkstreamState,
  type BatchId,
  type TaskDto,
} from '@10db/contracts';
import {
  addPrerequisite,
  copiesAtWorkOf,
  dependencyWaits,
  getBatch,
  getLocalCopy,
  getTask,
  listInbox,
  listWorkstreams,
  patchProject,
  patchTask,
  transitionBatch,
  transitionWorkstream,
  unfinishedCopyOf,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDeliveryHarness,
  type DeliveryHarness,
  recoverOn,
} from '../../test/delivery-harness';
import { inCopy } from '../../test/delivery-worlds';
import { START_REFUSED_OF_THESE_TASKS } from './index';
import { subscribeCopyQueue } from './copy-queue';

let h: DeliveryHarness;
let unsubscribe: () => void;
beforeEach(() => {
  h = createDeliveryHarness(
    {
      delivery: 'local',
      localCopies: true,
      copyTeardownCommand: 'true',
      defaultRigor: 'standard',
      maxLanes: 1,
    },
    { trigger: false },
  );
  unsubscribe = subscribeCopyQueue(h.bus, h.starter);
});
afterEach(() => {
  unsubscribe();
  h.close();
});

function runOf(task: TaskDto) {
  const run = listWorkstreams(h.store.db, {})
    .filter((w) => w.taskId === task.id)
    .at(-1);
  if (!run) throw new Error(`no run for ${task.title}`);
  return run;
}

/** Ends a copy the way a landing or an abandon does: its batch leaves the unfinished states. */
function end(batchId: BatchId, to: BatchState): void {
  h.state.write((w) => transitionBatch(w, batchId, { to, reason: 'test' }));
}

describe("a local project's copy tasks wait their turn", () => {
  it('queues a second copy task past the cap, then cuts it when the copy at work ends, with no one starting it', async () => {
    const first = h.starter.startTask(inCopy(h, 'Alpha').id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, first.id).state).toBe(BatchState.Open);

    const beta = inCopy(h, 'Beta');
    const second = h.starter.startTask(beta.id);

    // Accepted and held: one copy of the project is in progress, the other waits and is not cut.
    expect(getBatch(h.store.db, second.id).state).toBe(BatchState.Cutting);
    expect(getLocalCopy(h.store.db, second.id)?.step).toBe(CopyStep.Queued);
    expect(runOf(beta).state).toBe(WorkstreamState.Queued);
    expect(copiesAtWorkOf(h.store.db, h.project.id)[0]?.id).toBe(first.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, second.id).state).toBe(BatchState.Cutting);

    end(first.id, BatchState.Abandoned);
    await h.jobs.idle();

    expect(getBatch(h.store.db, second.id).state).toBe(BatchState.Open);
    expect(getLocalCopy(h.store.db, second.id)?.step).toBe(CopyStep.Open);
    expect(unfinishedCopyOf(h.store.db, h.project.id)?.id).toBe(second.id);
  });

  it('cuts copies up to the project cap, oldest first, and a hold or a raised cap changes when', async () => {
    const setCap = (maxLanes: number): void => {
      h.state.write((w) => patchProject(w, h.project.id, { maxLanes }));
    };
    setCap(2);
    const first = h.starter.startTask(inCopy(h, 'Alpha').id);
    const second = h.starter.startTask(inCopy(h, 'Beta').id);
    const third = h.starter.startTask(inCopy(h, 'Gamma').id);
    const fourth = h.starter.startTask(inCopy(h, 'Delta').id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, first.id).state).toBe(BatchState.Open);
    expect(getBatch(h.store.db, second.id).state).toBe(BatchState.Open);
    expect(getLocalCopy(h.store.db, third.id)?.step).toBe(CopyStep.Queued);
    expect(copiesAtWorkOf(h.store.db, h.project.id)).toHaveLength(2);

    // A landing holds no lane: the oldest waiting copy takes its room.
    end(first.id, BatchState.Shipping);
    await h.jobs.idle();
    expect(getBatch(h.store.db, third.id).state).toBe(BatchState.Open);
    expect(getLocalCopy(h.store.db, fourth.id)?.step).toBe(CopyStep.Queued);

    // Raising Most Tasks at Once cuts the next one.
    setCap(3);
    await h.jobs.idle();
    expect(getBatch(h.store.db, fourth.id).state).toBe(BatchState.Open);

    // While admission is held nothing is cut, new copies included; the next advance after it clears cuts.
    h.admission.held = true;
    end(second.id, BatchState.Abandoned);
    const fifth = h.starter.startTask(inCopy(h, 'Epsilon').id);
    h.starter.advanceCopyQueue();
    await h.jobs.idle();
    expect(getLocalCopy(h.store.db, fifth.id)?.step).toBe(CopyStep.Queued);
    h.admission.held = false;
    h.starter.advanceCopyQueue();
    await h.jobs.idle();
    expect(getBatch(h.store.db, fifth.id).state).toBe(BatchState.Open);
  });

  it('lends the slot of a copy whose run waits on a task to that task, and to no other copy', async () => {
    const alpha = inCopy(h, 'Alpha');
    const first = h.starter.startTask(alpha.id);
    await h.jobs.idle();
    // Older in line than the task Alpha comes to wait on, so only the lending can pass it over.
    const unrelated = h.starter.startTask(inCopy(h, 'Gamma').id);
    const beta = inCopy(h, 'Beta');
    const prerequisite = h.starter.startTask(beta.id);
    // Alpha's run finds mid-way that it can't go on without Beta; its copy is kept.
    h.state.write((w) => addPrerequisite(w, alpha.id, beta.id));

    h.starter.advanceCopyQueue();
    await h.jobs.idle();

    expect(getBatch(h.store.db, prerequisite.id).state).toBe(BatchState.Open);
    expect(getBatch(h.store.db, first.id).state).toBe(BatchState.Open);
    expect(getLocalCopy(h.store.db, unrelated.id)?.step).toBe(CopyStep.Queued);
  });

  it('frees the slot of a copy whose run ended holding only its branch, and keeps that copy', async () => {
    const alpha = inCopy(h, 'Alpha');
    const first = h.starter.startTask(alpha.id);
    await h.jobs.idle();
    const second = h.starter.startTask(inCopy(h, 'Beta').id);
    expect(getLocalCopy(h.store.db, second.id)?.step).toBe(CopyStep.Queued);

    const alphaRun = runOf(alpha);
    h.state.write((w) => {
      transitionWorkstream(w, alphaRun.id, {
        to: WorkstreamState.Held,
        fence: null,
        patch: {
          nextAction: {
            kind: 'held',
            cause: 'blocked',
            inboxId: mintId('InboxItem'),
            providerSessionId: null,
          },
        },
      });
    });
    h.starter.advanceCopyQueue();
    await h.jobs.idle();

    // The held copy stays as it was; only its slot went to the next copy.
    expect(getBatch(h.store.db, first.id).state).toBe(BatchState.Open);
    expect(getLocalCopy(h.store.db, first.id)?.step).toBe(CopyStep.Open);
    expect(getBatch(h.store.db, second.id).state).toBe(BatchState.Open);
    expect(copiesAtWorkOf(h.store.db, h.project.id)).toHaveLength(2);
  });

  it('puts a dependent of a waiting task in the same waiting copy', async () => {
    h.starter.startTask(inCopy(h, 'Alpha').id);
    await h.jobs.idle();
    const beta = inCopy(h, 'Beta');
    const gamma = inCopy(h, 'Gamma', [beta.id]);
    const second = h.starter.startTask(beta.id);
    const joined = h.starter.startTask(gamma.id);

    expect(joined.id).toBe(second.id);
    expect(listWorkstreams(h.store.db, { batchId: second.id }).map((w) => w.taskId)).toEqual([
      beta.id,
      gamma.id,
    ]);
  });

  it('queues a start that may wait, lets the next copy go first, and cuts it once the wait is over', async () => {
    const alpha = inCopy(h, 'Alpha');
    const first = h.starter.startTask(alpha.id);
    await h.jobs.idle();
    const beta = inCopy(h, 'Beta', [alpha.id]);
    const waiting = h.starter.startTask(beta.id, { afterDependencies: true });
    const next = h.starter.startTask(inCopy(h, 'Gamma').id);
    expect(getLocalCopy(h.store.db, waiting.id)?.step).toBe(CopyStep.Queued);

    // Alpha's copy frees its lane while its work has still not landed.
    end(first.id, BatchState.Shipping);
    await h.jobs.idle();
    expect(getBatch(h.store.db, next.id).state).toBe(BatchState.Open);
    expect(getLocalCopy(h.store.db, waiting.id)?.step).toBe(CopyStep.Queued);

    h.settle(runOf(alpha).id, WorkstreamState.Done);
    end(first.id, BatchState.Shipped);
    end(next.id, BatchState.Abandoned);
    h.starter.advanceCopyQueue();
    await h.jobs.idle();
    expect(getBatch(h.store.db, waiting.id).state).toBe(BatchState.Open);
  });

  it('keeps the queue through a restart, and cuts the next copy once its predecessor ended while down', async () => {
    const first = h.starter.startTask(inCopy(h, 'Alpha').id);
    await h.jobs.idle();
    const second = h.starter.startTask(inCopy(h, 'Beta').id);
    const restart = (): Promise<unknown> => recoverOn(h);

    await restart();
    await h.jobs.idle();
    // Recovery cuts a CUTTING row again, but not one that never began a cut.
    expect(getBatch(h.store.db, second.id).state).toBe(BatchState.Cutting);
    expect(getLocalCopy(h.store.db, second.id)?.step).toBe(CopyStep.Queued);

    unsubscribe();
    end(first.id, BatchState.Abandoned);
    await restart();
    h.starter.advanceCopyQueue();
    await h.jobs.idle();
    expect(getBatch(h.store.db, second.id).state).toBe(BatchState.Open);
  });

  it('drops a waiting copy whose task was cancelled, and goes on to the next', async () => {
    const first = h.starter.startTask(inCopy(h, 'Alpha').id);
    await h.jobs.idle();
    const beta = inCopy(h, 'Beta');
    const second = h.starter.startTask(beta.id);
    const third = h.starter.startTask(inCopy(h, 'Gamma').id);

    h.settle(runOf(beta).id, WorkstreamState.Cancelled);
    expect(() => getBatch(h.store.db, second.id)).toThrow();

    end(first.id, BatchState.Abandoned);
    await h.jobs.idle();
    expect(getBatch(h.store.db, third.id).state).toBe(BatchState.Open);
  });

  it('leaves a pulled copy that became unfit while it waited for the builder to start', async () => {
    const first = h.starter.startTask(inCopy(h, 'Alpha').id);
    await h.jobs.idle();
    const beta = inCopy(h, 'Beta');
    h.starter.startTask(beta.id, { selfStarted: true, pulled: true });
    h.store.write((w) => patchTask(w, beta.id, { rigor: 'light' }));

    end(first.id, BatchState.Abandoned);
    await h.jobs.idle();

    expect(getTask(h.store.db, beta.id).workspaceMode).toBe('shared');
    expect(listWorkstreams(h.store.db, {}).filter((w) => w.taskId === beta.id)).toMatchObject([
      { state: WorkstreamState.Cancelled },
    ]);
    // Of this task alone, so the card doesn't hold Auto-start for the whole project.
    expect(listInbox(h.store.db, { states: ['OPEN'] })).toMatchObject([
      { detail: { [START_REFUSED_OF_THESE_TASKS]: true, taskIds: [beta.id] } },
    ]);
  });

  it('cuts the fit members of a waiting copy and sends an unfit dependent to the folder behind them', async () => {
    const first = h.starter.startTask(inCopy(h, 'Alpha').id);
    await h.jobs.idle();
    const alpha = inCopy(h, 'Beta');
    const beta = inCopy(h, 'Gamma', [alpha.id]);
    const copy = h.starter.startTask(alpha.id);
    expect(h.starter.startTask(beta.id).id).toBe(copy.id);
    // Gamma's process loses its review step after it was admitted.
    h.store.write((w) => patchTask(w, beta.id, { rigor: 'light' }));

    end(first.id, BatchState.Abandoned);
    await h.jobs.idle();

    expect(getBatch(h.store.db, copy.id).state).toBe(BatchState.Open);
    expect(runOf(alpha).state).not.toBe(WorkstreamState.Cancelled);
    const task = getTask(h.store.db, beta.id);
    expect(task.workspaceMode).toBe('shared');
    expect(task.placementReason).toContain('review');
    const folderRuns = listWorkstreams(h.store.db, {}).filter(
      (w) => w.taskId === beta.id && w.state === WorkstreamState.Queued,
    );
    expect(folderRuns).toHaveLength(1);
    expect(folderRuns[0]?.batchId).toBeNull();
    // Its dependency is unfinished, so the scheduler holds that run until Beta's work has landed.
    expect(dependencyWaits(h.store.db, beta.id).map((w) => w.taskId)).toEqual([alpha.id]);
    expect(listInbox(h.store.db, { states: ['OPEN'] })).toEqual([]);
  });
});
