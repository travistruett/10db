import type { Json } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { readCapacitySetting } from './capacity';

describe('the capacity setting', () => {
  it.each<[string, Json | undefined, number, number, number, readonly string[]]>([
    ['never saved', undefined, 4, 20, 1, []],
    ['a valid save', { machineLaneCap: 12, diskFloorGb: 30, gateSlots: 3 }, 12, 30, 3, []],
    ['a save older than gate slots', { machineLaneCap: 12, diskFloorGb: 30 }, 12, 30, 1, []],
    [
      'a corrupt gate limit',
      { machineLaneCap: 12, diskFloorGb: 30, gateSlots: 0 },
      12,
      30,
      1,
      ['gateSlots'],
    ],
    ['a corrupt lane cap', { machineLaneCap: 'x', diskFloorGb: 30 }, 4, 30, 1, ['machineLaneCap']],
    [
      'not an object',
      'garbage',
      4,
      20,
      1,
      ['machineLaneCap', 'diskFloorGb', 'memoryFloorGb', 'gateSlots'],
    ],
  ])('reads %s', (_, stored, machineLaneCap, diskFloorGb, gateSlots, unreadable) => {
    expect(readCapacitySetting(stored)).toEqual({
      machineLaneCap,
      diskFloorGb,
      memoryFloorGb: 2,
      gateSlots,
      unreadable,
    });
  });
});
