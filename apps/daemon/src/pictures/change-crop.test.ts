import { describe, expect, it } from 'vitest';
import { planCrop, tidyOutlines, CROP_MIN_HEIGHT, CROP_MIN_WIDTH, CROP_PAD } from './change-crop';
import { compositeHtml } from './composite-html';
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
    expect(spot.outlines).toEqual([{ x: 600, y: 2000, width: 160, height: 32, bracket: false }]);

    // An insertion near the top moves everything below it: the viewport's worth, from just above the first cluster.
    const shifted = planCrop([cluster(0, 300, 1440, 3000)], tall, VIEWPORT);
    expect(shifted.kind).toBe('viewport');
    expect(shifted.box).toEqual({ x: 0, y: 300 - CROP_PAD, width: 1440, height: 900 });

    // Two spots far apart: the whole page, each outlined, and only the rows round them drawn.
    const apart = planCrop([cluster(100, 100, 64, 32), cluster(900, 3800, 64, 32)], tall, VIEWPORT);
    expect(apart.kind).toBe('page');
    expect(apart.outlines).toHaveLength(2);
    expect(apart.bands).toEqual([
      { x: 52, y: 0, width: 960, height: CROP_MIN_HEIGHT },
      { x: 52, y: 3681, width: 960, height: CROP_MIN_HEIGHT },
    ]);
    // So it is drawn at full size, before over after; and two wide pages are never squeezed side by side.
    const side = { dataUrl: 'data:image/png;base64,', width: 1440, height: 4000 };
    const draw = (bands: typeof apart.bands) =>
      compositeHtml({ before: side, after: side, bands, outlines: [], caption: null }).viewport;
    expect(draw(apart.bands)).toEqual({ width: 984, height: 1204 });
    expect(draw([{ x: 0, y: 0, width: 800, height: 900 }]).width).toBe(824);

    // A text change with no pixel cluster: the top of the page, nothing outlined.
    expect(planCrop([], tall, VIEWPORT)).toMatchObject({ kind: 'viewport', outlines: [] });

    // A page that grew by a row: the padding under the shorter one is the change.
    const grew = comparePages(white(320, 320), white(320, 400), new Set());
    expect(grew.height).toBe(400);
    expect(grew.clusters).toHaveLength(1);
    expect(grew.clusters[0]).toMatchObject({ y: 320, height: 80, width: 320 });
  });

  it('tidies outlines: drops covered ones, merges near ones, brackets a large one, unites a crowd', () => {
    const shown = { x: 0, y: 0, width: 1000, height: 1000 };
    const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
    // One inside another is dropped; two 20 px apart are one; a far one stays a box.
    expect(
      tidyOutlines(
        [box(0, 0, 100, 100), box(10, 10, 20, 20), box(110, 0, 50, 50), box(600, 600, 50, 50)],
        shown,
      ),
    ).toEqual([
      { ...box(600, 600, 50, 50), bracket: false },
      { ...box(0, 0, 160, 100), bracket: false },
    ]);
    // Over 35% of the shown part: a bracket, not a box over what it marks.
    expect(tidyOutlines([box(0, 0, 700, 600)], shown)).toEqual([
      { ...box(0, 0, 700, 600), bracket: true },
    ]);
    // More than six far-apart outlines are their union.
    const crowd = Array.from({ length: 7 }, (_, i) => box(i * 130, i * 130, 20, 20));
    expect(tidyOutlines(crowd, shown)).toEqual([{ ...box(0, 0, 800, 800), bracket: true }]);
  });
});
