import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { admitGate, HEAVY_GATE_SECONDS, type GateCost } from './gate-admission';
import { createGateSlots, type GateSlot } from './gate-slots';

const projectA = mintId('Project');
const projectB = mintId('Project');
const light: GateCost = { projectId: projectA, wallSeconds: 60 };
const lightElsewhere: GateCost = { projectId: projectB, wallSeconds: 90 };
const heavy: GateCost = { projectId: projectB, wallSeconds: HEAVY_GATE_SECONDS };
const unmeasured: GateCost = { projectId: projectB, wallSeconds: null };
const calm = { cores: 10, load: 3 };

describe('admitGate', () => {
  it.each([
    ['the first gate, whatever it costs', heavy, [], calm, true],
    ['an unmeasured first gate', null, [], calm, true],
    ['two light gates of different projects', lightElsewhere, [light], calm, true],
    ['a second light gate of the same project', { ...light }, [light], calm, false],
    ['a heavy gate beside a light one', heavy, [light], calm, false],
    ['a light gate beside a heavy one', lightElsewhere, [heavy], calm, false],
    ['a gate with no measure beside a light one', unmeasured, [light], calm, false],
    [
      'a light gate while the load is at the cores',
      lightElsewhere,
      [light],
      { cores: 10, load: 10 },
      false,
    ],
  ])('%s', (_, candidate, running, machine, admitted) => {
    expect(admitGate(candidate, running, machine)).toBe(admitted);
  });
});

describe('GateSlots with admission', () => {
  it('starts a light gate of another project at once and keeps one of the same project waiting', async () => {
    const slots = createGateSlots(2, (candidate, running) => admitGate(candidate, running, calm));
    const held = async (p: Promise<GateSlot | null>): Promise<GateSlot> => {
      const slot = await p;
      if (slot === null) throw new Error('expected a slot');
      return slot;
    };
    const first = await held(slots.acquire(undefined, undefined, undefined, light));
    const other = await held(slots.acquire(undefined, undefined, undefined, lightElsewhere));
    expect(slots.busy).toBe(2);
    other.release();
    const waiting = slots.acquire(undefined, undefined, undefined, { ...light });
    expect([slots.busy, slots.waiting]).toEqual([1, 1]);
    first.release();
    (await held(waiting)).release();
    expect(slots.busy).toBe(0);
  });
});
