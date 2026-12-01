import type { Cluster } from './picture-diff';

// What part of a changed page its image shows (spec docs/superpowers/specs/2026-11-30-10db-pictures-that-show-the-change-design.md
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

/** What the image shows: a `crop` of the clusters, the `viewport` where the change starts, or the `page` whole. */
export interface CropPlan {
  readonly kind: 'crop' | 'viewport' | 'page';
  readonly box: Box;
  /** The clusters to outline, in page coordinates and cut to the box. */
  readonly outlines: readonly Box[];
}

const area = (b: Box): number => b.width * b.height;

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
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
  const outlinesIn = (box: Box): Box[] =>
    clusters.flatMap((c) => {
      const inside = intersect(c, box);
      return inside === null ? [] : [inside];
    });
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
  return { kind: 'crop', box: padded, outlines: outlinesIn(padded) };
}
