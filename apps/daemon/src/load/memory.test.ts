import { describe, expect, it } from 'vitest';
import { MEMORY_CLEAR_MARGIN_BYTES, memoryHolds } from './memory';

const GB = 1_000_000_000;
const floorBytes = 2 * GB;

describe('the memory hold rule', () => {
  it.each<
    [
      string,
      {
        pressure: number | null;
        free: number | null;
        total?: number;
        floor?: number;
        busy: boolean;
        held: boolean;
      },
      boolean,
    ]
  >([
    ['normal pressure and room', { pressure: 1, free: 8 * GB, busy: true, held: false }, false],
    ['critical pressure', { pressure: 4, free: 8 * GB, busy: false, held: false }, true],
    ['a warning with a lane running', { pressure: 2, free: null, busy: true, held: false }, true],
    [
      'a warning with nothing running',
      { pressure: 2, free: null, busy: false, held: false },
      false,
    ],
    [
      'an engine under the floor',
      { pressure: 1, free: floorBytes - 1, busy: false, held: false },
      true,
    ],
    ['an engine at the floor', { pressure: 1, free: floorBytes, busy: false, held: false }, false],
    [
      'held inside the margin',
      { pressure: 1, free: floorBytes + MEMORY_CLEAR_MARGIN_BYTES - 1, busy: false, held: true },
      true,
    ],
    [
      'held at the margin',
      { pressure: 1, free: floorBytes + MEMORY_CLEAR_MARGIN_BYTES, busy: false, held: true },
      false,
    ],
    [
      'held, the warning ended with the last lane',
      { pressure: 2, free: null, busy: false, held: true },
      false,
    ],
    [
      'a floor of 0 never holds on the engine',
      { pressure: 1, free: 0, floor: 0, busy: true, held: false },
      false,
    ],
    [
      'a floor of 0 waits for no margin',
      { pressure: 1, free: 1, floor: 0, busy: true, held: true },
      false,
    ],
    [
      'no pressure read, no engine read',
      { pressure: null, free: null, busy: true, held: false },
      false,
    ],
    [
      'an engine whose whole memory is the floor is ignored',
      { pressure: 1, free: GB, total: floorBytes, busy: true, held: false },
      false,
    ],
    [
      'held, a small engine clears at its whole memory',
      { pressure: 1, free: 3 * GB, total: 3 * GB, busy: true, held: true },
      false,
    ],
    [
      'held, a small engine below its whole memory holds',
      { pressure: 1, free: 3 * GB - 1, total: 3 * GB, busy: true, held: true },
      true,
    ],
    ['no engine read while held', { pressure: 1, free: null, busy: true, held: true }, false],
  ])('%s', (_, input, expected) => {
    const reading = {
      pressure: input.pressure,
      engineFreeBytes: input.free,
      engineTotalBytes: input.total ?? (input.free === null ? null : 16 * GB),
      floorBytes: input.floor ?? floorBytes,
    };
    expect(memoryHolds({ reading, busy: input.busy, held: input.held })).toBe(expected);
  });
});
