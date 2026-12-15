import { describe, expect, it } from 'vitest';
import { mintId } from '@10db/contracts';
import { createGateSlots, GatePriority, GateSlotLimitError, type GateSlot } from './gate-slots';

async function held(slot: Promise<GateSlot | null>): Promise<GateSlot> {
  const granted = await slot;
  if (granted === null) throw new Error('expected a slot');
  return granted;
}

describe('GateSlots.setLimit', () => {
  it('grants waiters in rank when raised and lets running gates finish when lowered', async () => {
    const slots = createGateSlots(1);
    const first = await held(slots.acquire());
    const advice = slots.acquire(undefined, undefined, GatePriority.Advice);
    const decides = slots.acquire();
    expect(slots.waiting).toBe(2);

    // One more slot goes to the gate that decides, though it asked after the advice gate.
    slots.setLimit(2);
    const second = await held(decides);
    expect([slots.busy, slots.waiting]).toEqual([2, 1]);
    slots.setLimit(3);
    const third = await held(advice);
    expect([slots.busy, slots.waiting]).toEqual([3, 0]);

    // Lowered under the running count: nothing stops, and nothing new runs until the count is below it.
    slots.setLimit(1);
    const later = slots.acquire();
    first.release();
    second.release();
    expect([slots.busy, slots.waiting]).toEqual([1, 1]);
    third.release();
    await held(later);
    expect([slots.busy, slots.waiting]).toEqual([1, 0]);

    expect(() => {
      slots.setLimit(0);
    }).toThrow(GateSlotLimitError);
  });
});

describe('GateSlots head changes', () => {
  const projectA = mintId('Project');
  const projectB = mintId('Project');
  const cost = (projectId: typeof projectA) => ({ projectId, wallSeconds: 60 });

  it('uses a free slot after an ineligible queue head aborts', async () => {
    const slots = createGateSlots(2, (candidate) => candidate?.projectId === projectB);
    await held(slots.acquire(undefined, undefined, GatePriority.Decides, cost(projectA)));
    const abort = new AbortController();
    const blocked = slots.acquire(abort.signal, undefined, GatePriority.Decides, cost(projectA));
    const eligible = slots.acquire(undefined, undefined, GatePriority.Decides, cost(projectB));
    const granted: GateSlot[] = [];
    void eligible.then((slot) => {
      if (slot !== null) granted.push(slot);
    });

    abort.abort();
    await Promise.resolve();

    expect(await blocked).toBeNull();
    expect(granted).toHaveLength(1);
    expect([slots.busy, slots.waiting]).toEqual([2, 0]);
  });

  it('uses a free slot when deciding work replaces blocked advice at the head', async () => {
    const slots = createGateSlots(2, (candidate) => candidate?.projectId === projectB);
    await held(slots.acquire(undefined, undefined, GatePriority.Decides, cost(projectA)));
    void slots.acquire(undefined, undefined, GatePriority.Advice, cost(projectA));
    const deciding = slots.acquire(undefined, undefined, GatePriority.Decides, cost(projectB));
    const granted: GateSlot[] = [];
    void deciding.then((slot) => {
      if (slot !== null) granted.push(slot);
    });

    await Promise.resolve();

    expect(granted).toHaveLength(1);
    expect([slots.busy, slots.waiting]).toEqual([2, 1]);
  });
});
