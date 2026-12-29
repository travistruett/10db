import { mintId, TaskStatus } from '@10db/contracts';
import { getTask, insertWorkstream } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { waitFor } from '../../test/fixtures';
import { ManualClock } from '../clock';
import type { Judge } from '../judge';
import { createMarkDone } from './mark-done';
import { createSameWorkGate } from './same-work';

const PR = 'https://github.com/acme/widgets/pull/1934';
const TITLE = 'Make the task list short enough for a chat to read';

/** A gate whose model answers `p` for every pull request it is asked about. */
function gateOf(h: DeliveryHarness, p: number) {
  const seen = { asked: 0, wakes: 0 };
  const clock = new ManualClock();
  const judge: Pick<Judge, 'off' | 'ready' | 'assess'> = {
    off: false,
    ready: () => Promise.resolve(true),
    assess: (req) => {
      seen.asked += 1;
      return Promise.resolve({
        kind: 'answered',
        probabilities: Object.fromEntries(Object.keys(req.questions).map((id) => [id, p])),
        floor: 0.8,
        model: 'fake',
        latencyMs: 1,
        costUsd: null,
        callId: mintId('JudgeCall'),
      });
    },
  };
  const markDone = createMarkDone({
    state: h.state,
    inbox: h.inbox,
    cancelRun: () => Promise.reject(new Error('no run is going')),
    checkBatch: () => undefined,
  });
  const gate = createSameWorkGate({
    ctx: h.ctx,
    markDone,
    judge,
    clock,
    wake: () => {
      seen.wakes += 1;
    },
  });
  return { gate, seen, clock };
}

function mergedAfter(createdAt: string, h: DeliveryHarness): void {
  h.gh.mergedPulls.push({
    url: PR,
    title: 'fix: make the task list short enough for a chat',
    body: '',
    mergedAt: new Date(Date.parse(createdAt) + 60_000).toISOString(),
  });
}

describe('the same-work check before 10db starts a task', () => {
  it('holds a task a merged pull request appears to have done, and names it', async () => {
    const h = createDeliveryHarness();
    const task = h.addTask(TITLE);
    mergedAfter(task.createdAt, h);
    const { gate, seen, clock } = gateOf(h, 0.95);
    const started: string[] = [];

    gate.whenClear(task, () => started.push(task.title));
    await waitFor(() => seen.wakes > 0);

    const held = getTask(h.store.db, task.id);
    expect(held).toMatchObject({
      status: TaskStatus.Open,
      maybeDoneBy: { url: PR, title: 'fix: make the task list short enough for a chat' },
    });
    expect(gate.answer(held)).toBe('held');
    expect(started).toEqual([]);
    expect(h.notices().map((notice) => notice.taskId)).toEqual([task.id]);

    // One the builder starts while it is checked is running, so nothing says it was not started.
    const taken = h.addTask(TITLE);
    gate.whenClear(taken, () => started.push(taken.title));
    h.state.write((ctx) =>
      insertWorkstream(ctx, taken.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
    );
    await waitFor(() => seen.wakes > 1);
    const running = getTask(h.store.db, taken.id);
    expect(running.maybeDoneBy).toBeUndefined();
    expect(h.notices().map((notice) => notice.taskId)).toEqual([task.id]);
    clock.advance(10 * 60_000);
    expect(gate.answer(running)).toBe('clear');
  });

  it('starts a task the pull request did not do, and does not ask about it again', async () => {
    const h = createDeliveryHarness();
    const task = h.addTask(TITLE);
    mergedAfter(task.createdAt, h);
    const { gate, seen, clock } = gateOf(h, 0.1);
    const started: string[] = [];

    gate.whenClear(task, () => started.push(task.title));
    await waitFor(() => seen.wakes > 0);
    expect(started).toEqual([TITLE]);
    expect(gate.answer(task)).toBe('clear');

    // The verdict goes stale, so GitHub is read again, but the answered pull request is not judged twice.
    clock.advance(10 * 60_000);
    expect(gate.answer(task)).toBe('checking');
    await waitFor(() => seen.wakes > 1);
    expect(seen.asked).toBe(1);
    expect(getTask(h.store.db, task.id).maybeDoneBy).toBeUndefined();
  });
});
