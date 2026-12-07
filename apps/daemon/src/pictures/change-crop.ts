import type { Cluster } from './picture-diff';

// What part of a changed page its image shows (spec ~/Agents/notes/10db/specs/2026-11-30-10db-pictures-that-show-the-change-design.md
// §3.1): the changed clusters' box with room round it, or, when the change is spread over most of the page or far
// apart, the viewport's worth where it starts or the whole page.

/** A rectangle of the page, in pixels. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Room round the clusters' box. */
export const CROP_PAD = 48;
/** The smallest crop. */
export const CROP_MIN_WIDTH = 480;
export const CROP_MIN_HEIGHT = 270;
/** Clusters covering more of the page than this share are a page that shifted, not a spot that changed. */
const SHIFTED_SHARE = 0.5;
/** A crop holding more of the page than this share is no crop: the page is shown whole. */
const WHOLE_SHARE = 0.5;

/** A change to mark on the shown part: a box round it, or, when it covers much of that part, a bracket beside it. */
export interface Outline extends Box {
  readonly bracket: boolean;
}

/** An outline lying this share inside another is covered by it. */
const COVERED_SHARE = 0.8;
/** Outlines this close (px) are one. */
const MERGE_GAP = 32;
/** The most clusters tidied into outlines. */
const MAX_CLUSTERS = 50;
/** More outlines than this are drawn as their union. */
const MAX_OUTLINES = 6;
/** An outline covering more than this share of the shown part is a bracket in its margin. */
const BRACKET_SHARE = 0.35;

/** What the image shows: a `crop` of the clusters, the `viewport` where the change starts, or the `page` whole. */
export interface CropPlan {
  readonly kind: 'crop' | 'viewport' | 'page';
  readonly box: Box;
  /** The changes to mark, in page coordinates and cut to the box, tidied (`tidyOutlines`). */
  readonly outlines: readonly Outline[];
}

const area = (b: Box): number => b.width * b.height;

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/** Whether two boxes lie within `gap` pixels of each other on both axes. */
const near = (a: Box, b: Box, gap: number): boolean =>
  a.x - gap < b.x + b.width &&
  b.x - gap < a.x + a.width &&
  a.y - gap < b.y + b.height &&
  b.y - gap < a.y + a.height;

/**
 * Makes the changed boxes readable: one lying 80% inside another is dropped, those within 32 px of each other are
 * merged until none are, more than six become their union, and one covering over 35% of the shown part is a bracket
 * in the margin instead of a box over what it marks.
 */
export function tidyOutlines(outlines: readonly Box[], shown: Box): Outline[] {
  let boxes = outlines.filter(
    (o, i) =>
      !outlines.some((other, j) => {
        if (i === j) return false;
        const inside = intersect(o, other);
        if (inside === null || area(inside) / area(o) < COVERED_SHARE) return false;
        // Two alike are one: the later is the one dropped.
        return area(other) > area(o) || (area(other) === area(o) && j < i);
      }),
  );
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < boxes.length && !merged; i += 1)
      for (let j = i + 1; j < boxes.length && !merged; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        if (a === undefined || b === undefined || !near(a, b, MERGE_GAP)) continue;
        boxes = [...boxes.filter((_, k) => k !== i && k !== j), union(a, b)];
        merged = true;
      }
  }
  const first = boxes[0];
  if (boxes.length > MAX_OUTLINES && first !== undefined)
    boxes = [boxes.reduce((all, b) => union(all, b), first)];
  return boxes.map((b) => ({ ...b, bracket: area(b) / area(shown) > BRACKET_SHARE }));
}

/** `box` grown to at least `width` by `height` about its centre, then moved to lie inside the canvas. */
function grown(box: Box, width: number, height: number, canvas: Box): Box {
  const w = Math.min(canvas.width, Math.max(box.width, width));
  const h = Math.min(canvas.height, Math.max(box.height, height));
  const x = Math.min(Math.max(0, Math.round(box.x + box.width / 2 - w / 2)), canvas.width - w);
  const y = Math.min(Math.max(0, Math.round(box.y + box.height / 2 - h / 2)), canvas.height - h);
  return { x, y, width: w, height: h };
}

/**
 * What to show of a page of `canvas` size whose changed `clusters` were found: with none (the text changed,
 * not the pixels) the top of the page; with most of the page covered the viewport's worth starting just above
 * the first cluster; with the clusters' padded box a large part of the page the page whole; else that box.
 */
export function planCrop(
  clusters: readonly Cluster[],
  canvasSize: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): CropPlan {
  const canvas: Box = { x: 0, y: 0, width: canvasSize.width, height: canvasSize.height };
  const window = (top: number): Box => ({
    x: 0,
    y: Math.min(Math.max(0, top), Math.max(0, canvas.height - viewport.height)),
    width: Math.min(canvas.width, viewport.width),
    height: Math.min(canvas.height, viewport.height),
  });
  // At most the biggest `MAX_CLUSTERS` by pixels are tidied. A cropped change is measured against the whole page:
  // its box is already the change, so a bracket would only hide it.
  const biggest = [...clusters].sort((a, b) => b.pixels - a.pixels).slice(0, MAX_CLUSTERS);
  const outlinesIn = (box: Box, measured: Box = box): Outline[] =>
    tidyOutlines(
      biggest.flatMap((c) => {
        const inside = intersect(c, box);
        return inside === null ? [] : [inside];
      }),
      measured,
    );
  if (clusters.length === 0) {
    const box = window(0);
    return { kind: 'viewport', box, outlines: [] };
  }
  const covered = clusters.reduce((sum, c) => sum + area(c), 0) / area(canvas);
  const top = Math.min(...clusters.map((c) => c.y));
  if (covered > SHIFTED_SHARE) {
    const box = window(top - CROP_PAD);
    return { kind: 'viewport', box, outlines: outlinesIn(box) };
  }
  const left = Math.min(...clusters.map((c) => c.x));
  const right = Math.max(...clusters.map((c) => c.x + c.width));
  const bottom = Math.max(...clusters.map((c) => c.y + c.height));
  const padded = grown(
    {
      x: Math.max(0, left - CROP_PAD),
      y: Math.max(0, top - CROP_PAD),
      width: Math.min(canvas.width, right + CROP_PAD) - Math.max(0, left - CROP_PAD),
      height: Math.min(canvas.height, bottom + CROP_PAD) - Math.max(0, top - CROP_PAD),
    },
    CROP_MIN_WIDTH,
    CROP_MIN_HEIGHT,
    canvas,
  );
  if (area(padded) / area(canvas) > WHOLE_SHARE)
    return { kind: 'page', box: canvas, outlines: outlinesIn(canvas) };
  return { kind: 'crop', box: padded, outlines: outlinesIn(padded, canvas) };
}
