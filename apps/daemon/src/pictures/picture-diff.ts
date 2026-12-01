import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import type { LiveMask } from './live-text';

// How two pictures of a page are compared: pixelmatch over the decoded PNGs, the differing pixels
// clustered on a grid, and the pixels that moved by themselves while a shot settled ignored.

/** The side of a grid cell, in pixels: a cluster is a group of touching cells that hold differing pixels. */
export const GRID = 16;
/** A cluster under this many differing pixels is noise, not a change. */
export const MIN_CLUSTER_PIXELS = 10;
/** pixelmatch's matching threshold. */
const THRESHOLD = 0.1;

export interface Cluster {
  /** The box of the cluster's cells, in pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The differing pixels it holds. */
  readonly pixels: number;
}

export interface DecodedPicture {
  readonly width: number;
  readonly height: number;
  /** RGBA, one byte a channel. */
  readonly data: Uint8Array;
}

/** A PNG's pixels; throws when the bytes are not one. */
export function decodePicture(png: Uint8Array): DecodedPicture {
  const { width, height, data } = PNG.sync.read(Buffer.from(png));
  return { width, height, data };
}

const columnsOf = (width: number): number => Math.ceil(width / GRID);

/**
 * Groups the changed pixels (`changed`, one byte a pixel, non-zero for a change) into clusters: cells of
 * `GRID` pixels that hold one, joined to the cells touching them, even at a corner. A cluster with fewer
 * than `MIN_CLUSTER_PIXELS` pixels is dropped.
 */
export function clusterChanges(changed: Uint8Array, width: number, height: number): Cluster[] {
  const columns = columnsOf(width);
  const rows = Math.ceil(height / GRID);
  const counts = new Uint32Array(columns * rows);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      if (changed[y * width + x] === 0) continue;
      const cell = Math.floor(y / GRID) * columns + Math.floor(x / GRID);
      counts[cell] = (counts[cell] ?? 0) + 1;
    }
  const seen = new Uint8Array(counts.length);
  const clusters: Cluster[] = [];
  for (let start = 0; start < counts.length; start += 1) {
    if (counts[start] === 0 || seen[start] === 1) continue;
    const stack = [start];
    seen[start] = 1;
    let pixels = 0;
    let [minX, minY, maxX, maxY] = [columns, rows, 0, 0];
    for (let cell = stack.pop(); cell !== undefined; cell = stack.pop()) {
      const cx = cell % columns;
      const cy = Math.floor(cell / columns);
      pixels += counts[cell] ?? 0;
      [minX, minY, maxX, maxY] = [
        Math.min(minX, cx),
        Math.min(minY, cy),
        Math.max(maxX, cx),
        Math.max(maxY, cy),
      ];
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= columns || ny >= rows) continue;
          const next = ny * columns + nx;
          if (counts[next] === 0 || seen[next] === 1) continue;
          seen[next] = 1;
          stack.push(next);
        }
    }
    if (pixels >= MIN_CLUSTER_PIXELS)
      clusters.push({
        x: minX * GRID,
        y: minY * GRID,
        width: Math.min(width, (maxX + 1) * GRID) - minX * GRID,
        height: Math.min(height, (maxY + 1) * GRID) - minY * GRID,
        pixels,
      });
  }
  return clusters;
}

/** The pixels pixelmatch calls different, one byte each; `ignore` pixels (non-zero) are skipped. */
function changedPixels(a: DecodedPicture, b: DecodedPicture, ignore?: Uint8Array): Uint8Array {
  const output = new Uint8Array(a.width * a.height * 4);
  pixelmatch(a.data, b.data, output, a.width, a.height, {
    threshold: THRESHOLD,
    diffMask: true,
    ...(ignore === undefined ? {} : { ignoreMask: ignore }),
  });
  const changed = new Uint8Array(a.width * a.height);
  for (let i = 0; i < changed.length; i += 1) changed[i] = output[i * 4 + 3] === 0 ? 0 : 1;
  return changed;
}

/** The grid cells (their numbers, row by row) holding a pixel that differs between two shots of one size. */
export function motionCells(a: DecodedPicture, b: DecodedPicture): number[] {
  if (a.width !== b.width || a.height !== b.height) return [];
  const changed = changedPixels(a, b);
  const columns = columnsOf(a.width);
  const cells = new Set<number>();
  for (let i = 0; i < changed.length; i += 1)
    if (changed[i] !== 0)
      cells.add(Math.floor(i / a.width / GRID) * columns + Math.floor((i % a.width) / GRID));
  return [...cells].sort((x, y) => x - y);
}

/** One byte a pixel, non-zero inside any of the cells (of shots `width` by `height`). */
function ignoreMaskOf(cells: ReadonlySet<number>, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const columns = columnsOf(width);
  for (const cell of cells) {
    const x0 = (cell % columns) * GRID;
    const y0 = Math.floor(cell / columns) * GRID;
    for (let y = y0; y < Math.min(height, y0 + GRID); y += 1)
      mask.fill(1, y * width + x0, y * width + Math.min(width, x0 + GRID));
  }
  return mask;
}

/** Marks every pixel inside the live rectangles (document coordinates) in `mask`, a picture of `width` by `height`. */
function paintLive(
  mask: Uint8Array,
  width: number,
  height: number,
  live: readonly LiveMask[],
): Uint8Array {
  for (const box of live) {
    const x0 = Math.max(0, Math.floor(box.x));
    const x1 = Math.min(width, Math.ceil(box.x + box.width));
    if (x1 <= x0) continue;
    for (
      let y = Math.max(0, Math.floor(box.y));
      y < Math.min(height, Math.ceil(box.y + box.height));
      y += 1
    )
      mask.fill(1, y * width + x0, y * width + x1);
  }
  return mask;
}

/** What comparing two pictures found. `changed` carries what is left once noise and motion are set aside. */
export type Comparison =
  | { readonly kind: 'same'; readonly pixels: number }
  | { readonly kind: 'changed'; readonly pixels: number; readonly clusters: readonly Cluster[] }
  | { readonly kind: 'resized' };

/**
 * Compares a before with an after: pixelmatch with the cells either shot's motion mask names ignored,
 * and the live-text rectangles (`live`) ignored, then the cluster rule. Pictures of two sizes are `resized`: the page
 * itself changed shape.
 */
export function comparePictures(
  before: DecodedPicture,
  after: DecodedPicture,
  motion: ReadonlySet<number>,
  live: readonly LiveMask[] = [],
): Comparison {
  if (before.width !== after.width || before.height !== after.height) return { kind: 'resized' };
  const changed = changedPixels(
    before,
    after,
    paintLive(ignoreMaskOf(motion, before.width, before.height), before.width, before.height, live),
  );
  const clusters = clusterChanges(changed, before.width, before.height);
  const pixels = changed.reduce((sum, c) => sum + c, 0);
  return clusters.length === 0 ? { kind: 'same', pixels } : { kind: 'changed', pixels, clusters };
}

/** A picture drawn onto a canvas of another size, the rest filled with a colour no page uses. */
function paddedTo(picture: DecodedPicture, width: number, height: number): DecodedPicture {
  if (picture.width === width && picture.height === height) return picture;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 2] = 255;
    data[i + 3] = 255;
  }
  for (let y = 0; y < picture.height; y += 1)
    data.set(
      picture.data.subarray(y * picture.width * 4, (y + 1) * picture.width * 4),
      y * width * 4,
    );
  return { width, height, data };
}

/** What comparing two whole pages found, on the canvas that holds the taller and the wider of them. */
export interface PageComparison {
  readonly width: number;
  readonly height: number;
  readonly clusters: readonly Cluster[];
}

/**
 * Compares two whole-page pictures of any size: the smaller is padded to the canvas holding both, and the
 * padding counts as changed, so a page that grew or shrank shows where. The cells the shots' motion names
 * and the live-text rectangles are ignored, as in `comparePictures`.
 */
export function comparePages(
  before: DecodedPicture,
  after: DecodedPicture,
  motion: ReadonlySet<number>,
  live: readonly LiveMask[] = [],
): PageComparison {
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  const changed = changedPixels(
    paddedTo(before, width, height),
    paddedTo(after, width, height),
    paintLive(ignoreMaskOf(motion, width, height), width, height, live),
  );
  return { width, height, clusters: clusterChanges(changed, width, height) };
}
