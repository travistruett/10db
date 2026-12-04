import { describe, expect, it } from 'vitest';
import { HoldKind, type Hold, type HoldReason } from '../verify';
import { createDrain, holdBoth } from './drain';

/** A hold the test opens and closes, as the load guard does. */
function loadHold(since: Date) {
  let on = true;
  const waiting = new Set<() => void>();
  const hold: Hold = {
    holding: () => on,
    reason: () => (on ? { kind: HoldKind.Overload, since } : null),
    untilClear: () =>
      on
        ? new Promise<boolean>((resolve) => {
            const open = (): void => {
              waiting.delete(open);
              resolve(true);
            };
            waiting.add(open);
          })
        : Promise.resolve(true),
  };
  return {
    hold,
    clear: () => {
      on = false;
      for (const open of [...waiting]) open();
    },
  };
}

describe('holdBoth', () => {
  it('counts a lane held for load as parked outside the drain, tells it each hold in turn, and lets it go when neither holds', async () => {
    const overloadedAt = new Date('2026-11-14T00:49:40.000Z');
    const drainedAt = new Date('2026-11-14T00:58:45.000Z');
    const load = loadHold(overloadedAt);
    const drain = createDrain();
    const start = holdBoth([load.hold, drain]);
    const told: HoldReason[] = [];

    const released = start.untilClear(undefined, (reason) => told.push(reason));
    // The lane waits at the load guard: the drain does not count it, so a sum of the two would.
    expect(start.parked()).toBe(1);
    expect(start.parkedAt(drain)).toBe(0);
    expect(drain.parked()).toBe(0);
    expect(start.reason()).toEqual({ kind: HoldKind.Overload, since: overloadedAt });

    // The update starts draining while the lane waits for load, and the load then clears.
    drain.begin(drainedAt);
    load.clear();
    await Promise.resolve();
    await Promise.resolve();
    expect(start.parkedAt(drain)).toBe(1);
    expect(drain.parked()).toBe(1);
    expect(start.parked()).toBe(1);
    expect(told).toEqual([
      { kind: HoldKind.Overload, since: overloadedAt },
      { kind: HoldKind.Update, since: drainedAt },
    ]);

    drain.end();
    await expect(released).resolves.toBe(true);
    expect(start.parked()).toBe(0);
    expect(start.reason()).toBeNull();
  });
});
