import { describe, expect, it } from 'vitest';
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
