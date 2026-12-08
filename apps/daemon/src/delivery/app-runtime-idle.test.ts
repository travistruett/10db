import {
  AppTargetKind,
  EventType,
  HoldFor,
  StopRefusal,
  VerifyThrough,
  WorkstreamState,
} from '@10db/contracts';
import { listEventsAfter, listInbox, listWorkstreams, patchTask } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness(
    {
      delivery: 'local',
      localCopies: true,
      appStartCommand: 'echo http://127.0.0.1:9999',
      copiesRunApp: true,
      devLoginCommand: null,
      defaultRigor: 'standard',
    },
    { trigger: false },
  );
});
afterEach(() => {
  h.close();
});

const MIN = 60_000;
const HALF_MIN = 30_000;

const notices = (): string[] =>
  listEventsAfter(h.store.db, 0, 10_000)
    .filter((e) => e.type === EventType.NoticePosted)
    .map((e) => String((e.data as { key?: string }).key));

describe('a copy app no one looks at', () => {
  it('stops after 15 minutes unseen with one notice and no card, never while its batch runs or a Preview shows it', async () => {
    const clock = new ManualClock();
    const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
      clock,
      memory: () => ({ pressure: 1, engineFreeBytes: null, engineTotalBytes: null, floorBytes: 0 }),
      processes: { rows: () => Promise.resolve([]), files: () => Promise.resolve(new Map()) },
    });
    // Moves the clock in the meter's own steps, letting each sample finish before the next is due.
    const pass = async (ms: number, each?: () => void): Promise<void> => {
      for (let spent = 0; spent < ms; spent += HALF_MIN) {
        clock.advance(HALF_MIN);
        each?.();
        for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
      }
    };

    const task = h.addTask('Alpha');
    h.store.write((w) => patchTask(w, task.id, { workspaceMode: 'worktree' }));
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    const [run] = listWorkstreams(h.store.db, { batchId: batch.id });
    if (!run) throw new Error('no workstream');
    h.settle(run.id, WorkstreamState.Running);
    const target = { kind: AppTargetKind.Task, taskId: task.id } as const;
    const options = { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null } as const;
    const held = await runtime.hold(target, options, new AbortController().signal);
    if (!held.ok) throw new Error(held.problem);
    const { copyId } = held.lease.copy;
    held.lease.release();

    // Its lane's run is live: 20 minutes unseen stops nothing.
    await pass(20 * MIN);
    expect(runtime.appUrlOf(copyId)).not.toBeNull();
    expect(runtime.resources().apps[0]?.refusesStop).toBe(StopRefusal.LiveRun);
    expect(notices()).toEqual([]);

    // A Preview window reports each minute: the app stays however long it is shown.
    h.settle(run.id, WorkstreamState.Done);
    runtime.seen(copyId);
    let beat = 0;
    await pass(40 * MIN, () => {
      beat += 1;
      if (beat % 2 === 0) runtime.seen(copyId);
    });
    expect(runtime.appUrlOf(copyId)).not.toBeNull();

    // Once nothing shows it, it stops: one notice, no card.
    await pass(20 * MIN);
    expect(runtime.appUrlOf(copyId)).toBeNull();
    expect(notices()).toEqual([`app-idle:${copyId}`]);
    expect(listInbox(h.store.db, { states: ['OPEN'] })).toEqual([]);
  });
});
