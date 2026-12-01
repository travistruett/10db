import { describe, expect, it } from 'vitest';
import { clusterChanges, GRID, MIN_CLUSTER_PIXELS } from './picture-diff';

// The rule that turns differing pixels into changes: pixels in touching 16 px cells are one cluster, and a
// cluster of fewer than ten pixels is noise.

const W = 128;
const H = 64;

/** A mask with a block of changed pixels at (x, y), `w` wide and `h` high. */
function mask(...blocks: [number, number, number, number][]): Uint8Array {
  const m = new Uint8Array(W * H);
  for (const [x, y, w, h] of blocks)
    for (let j = y; j < y + h; j += 1) m.fill(1, j * W + x, j * W + x + w);
  return m;
}

describe('clustering changed pixels', () => {
  it.each<[string, Uint8Array, number[]]>([
    ['nothing changed', mask(), []],
    [`under ${String(MIN_CLUSTER_PIXELS)} pixels is noise`, mask([5, 5, 3, 3]), []],
    ['exactly the least counts', mask([5, 5, 5, 2]), [10]],
    ['one block is one cluster', mask([20, 20, 10, 10]), [100]],
    ['cells that touch at a corner join', mask([GRID - 2, GRID - 2, 4, 4]), [16]],
    ['far blocks are two clusters', mask([2, 2, 4, 4], [100, 40, 4, 4]), [16, 16]],
    ['noise beside a real cluster is dropped', mask([2, 2, 4, 4], [100, 40, 2, 2]), [16]],
  ])('%s', (_name, changed, pixels) => {
    expect(clusterChanges(changed, W, H).map((c) => c.pixels)).toEqual(pixels);
  });
});
