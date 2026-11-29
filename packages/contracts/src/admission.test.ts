import { describe, expect, it } from 'vitest';
import { suggestedCapacity } from './admission';

const GB = 1024 ** 3;

describe('suggestedCapacity', () => {
  it.each([
    { cores: 10, gb: 32, machineLaneCap: 5, gateSlots: 1 },
    { cores: 40, gb: 48, machineLaneCap: 12, gateSlots: 5 },
    { cores: 4, gb: 8, machineLaneCap: 4, gateSlots: 1 },
    { cores: 64, gb: 512, machineLaneCap: 32, gateSlots: 8 },
  ])(
    'suggests $machineLaneCap lanes and $gateSlots gates for $cores cores and $gb GB',
    ({ cores, gb, machineLaneCap, gateSlots }) => {
      expect(suggestedCapacity(cores, gb * GB)).toEqual({ machineLaneCap, gateSlots });
    },
  );
});
