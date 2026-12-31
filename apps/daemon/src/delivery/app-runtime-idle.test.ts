import {
  AppStartChoice,
  AppTargetKind,
  EventType,
  HoldFor,
  StopRefusal,
  VerifyThrough,
  WorkstreamState,
} from '@10db/contracts';
import { listEventsAfter, listInbox, listWorkstreams, patchProject, patchTask } from '@10db/db';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppWait } from '../app-runtime';
import { ManualClock } from '../clock';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { waitFor } from '../../test/fixtures';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';

let h: DeliveryHarness;
/** The folder the copy under test runs in. */
let folder = '';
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
const MIN = 60_000;
const HALF_MIN = 30_000;
const GB = 1_000_000_000;

const notices = (): string[] =>
  listEventsAfter(h.store.db, 0, 10_000)
    .filter((e) => e.type === EventType.NoticePosted)
    .map((e) => String((e.data as { key?: string }).key));

describe('the app runtime over time and memory', () => {
  it("stops an app unseen for 15 minutes with one notice, sparing a live batch and an app reported seen, and leaves a lane copy's containers running", async () => {
    const clock = new ManualClock();
    // The engine the copy's containers run on: what it is asked to stop is what a lane would find stopped.
    const stopped: string[] = [];
    h.state.write((w) => patchProject(w, h.project.id, { sandboxDocker: true }));
    const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
      clock,
      copyContainers: {
        list: () =>
          Promise.resolve({
            containers: [
              {
                id: 'web',
                names: ['/web'],
                image: 'app',
                binds: [folder],
                composeDir: null,
                composeProject: null,
                socket: '/engine.sock',
              },
            ],
            failed: [],
          }),
        stop: (container) => {
          stopped.push(container.id);
          return Promise.resolve();
        },
        start: () => Promise.resolve('started'),
        starting: () => Promise.resolve(false),
      },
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
    folder = held.lease.copy.folder;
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
    // A lane may start in the copy at any moment and nothing would wake its containers: they keep running.
    expect(stopped).toEqual([]);
    expect(listInbox(h.store.db, { states: ['OPEN'] })).toEqual([]);
  });

  it('a start waiting for memory goes on within seconds of the shortage ending, or when told to start anyway', async () => {
    const clock = new ManualClock();
    // The runtime knows only what was last read: `now` is the Mac, `read` is the reading.
    const now = { pressure: 4, engineFreeBytes: 8 * GB };
    let read = { ...now };
    const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
      clock,
      memory: () => ({ ...read, engineTotalBytes: 8 * GB, floorBytes: 2 * GB }),
      readMemory: () => {
        read = { ...now };
        return Promise.resolve();
      },
    });
    const target = { kind: AppTargetKind.Scratch, projectId: h.project.id } as const;
    const options = { through: VerifyThrough.App, holdFor: HoldFor.Builder, forRun: null } as const;

    // Critical pressure refuses a start and offers no way to start anyway; Cancel ends the hold at once.
    const asked = await runtime.hold(target, options, new AbortController().signal);
    if (asked.ok || asked.ask === null) throw new Error('the start was not asked about');
    expect(asked.ask.options.map((o) => o.choice)).not.toContain(AppStartChoice.StartAnyway);
    const cancelled = await runtime.hold(
      target,
      { ...options, answer: { choice: AppStartChoice.Cancel, stops: null } },
      new AbortController().signal,
    );
    expect(cancelled.ok).toBe(false);

    // Waiting reads the memory again every few seconds, though nothing runs.
    const waits: AppWait[] = [];
    const wait = () =>
      runtime.hold(
        target,
        {
          ...options,
          answer: { choice: AppStartChoice.Wait, stops: null },
          onWait: (one) => waits.push(one),
        },
        new AbortController().signal,
      );
    const eased = wait();
    // The copy is cut for real first, which takes git a moment.
    await waitFor(() => runtime.waiting(target));
    now.pressure = 1;
    clock.advance(5_000);
    const held = await eased;
    if (!held.ok) throw new Error(held.problem);
    held.lease.release();
    await runtime.retire(target);

    // Docker is what is short: the wait says so, and the builder may start without the room.
    now.engineFreeBytes = GB;
    const told = wait();
    await waitFor(() => runtime.waiting(target));
    expect(waits.at(-1)?.ask.sentence).toContain('Docker has 1.0 GB of its 8.0 GB free');
    waits.at(-1)?.startAnyway();
    const started = await told;
    if (!started.ok) throw new Error(started.problem);
    started.lease.release();
    await runtime.retire(target);
  });
});
