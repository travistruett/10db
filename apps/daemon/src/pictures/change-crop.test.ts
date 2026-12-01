import { describe, expect, it } from 'vitest';
import { planCrop, CROP_MIN_HEIGHT, CROP_MIN_WIDTH, CROP_PAD } from './change-crop';
import { comparePages, type Cluster, type DecodedPicture } from './picture-diff';

const cluster = (x: number, y: number, width: number, height: number): Cluster => ({
  x,
  y,
  width,
  height,
  pixels: 100,
});
const white = (width: number, height: number): DecodedPicture => ({
  width,
  height,
  data: new Uint8Array(width * height * 4).fill(255),
});
const VIEWPORT = { width: 1440, height: 900 };

describe('what the image of a changed page shows', () => {
  it('crops to the clusters with room, falls back to the viewport for a shifted page, shows far-apart changes whole, and counts padding as a change', () => {
    const tall = { width: 1440, height: 4000 };
    // One spot: its box with 48 px round it, and at least 480 by 270 on a small spot.
    const spot = planCrop([cluster(600, 2000, 160, 32)], tall, VIEWPORT);
    expect(spot).toMatchObject({ kind: 'crop' });
    expect(spot.box.width).toBeGreaterThanOrEqual(CROP_MIN_WIDTH);
    expect(spot.box.height).toBeGreaterThanOrEqual(CROP_MIN_HEIGHT);
    expect(spot.box.x).toBeLessThanOrEqual(600 - CROP_PAD);
    expect(spot.outlines).toEqual([{ x: 600, y: 2000, width: 160, height: 32 }]);

    // An insertion near the top moves everything below it: the viewport's worth, from just above the first cluster.
    const shifted = planCrop([cluster(0, 300, 1440, 3000)], tall, VIEWPORT);
    expect(shifted.kind).toBe('viewport');
    expect(shifted.box).toEqual({ x: 0, y: 300 - CROP_PAD, width: 1440, height: 900 });

    // Two spots far apart: the whole page, each outlined.
    const apart = planCrop([cluster(100, 100, 64, 32), cluster(900, 3800, 64, 32)], tall, VIEWPORT);
    expect(apart.kind).toBe('page');
    expect(apart.outlines).toHaveLength(2);

    // A text change with no pixel cluster: the top of the page, nothing outlined.
    expect(planCrop([], tall, VIEWPORT)).toMatchObject({ kind: 'viewport', outlines: [] });

    // A page that grew by a row: the padding under the shorter one is the change.
    const grew = comparePages(white(320, 320), white(320, 400), new Set());
    expect(grew.height).toBe(400);
    expect(grew.clusters).toHaveLength(1);
    expect(grew.clusters[0]).toMatchObject({ y: 320, height: 80, width: 320 });
  });
});
