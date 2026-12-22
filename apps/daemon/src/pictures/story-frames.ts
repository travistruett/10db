import type { ScreenViewport } from '@10db/contracts';
import * as gifenc from 'gifenc';
import type { DecodedPicture } from './picture-diff.js';

// Node loads gifenc's CommonJS build, whose names are on `default`; a bundler or vite gives them directly.
const { applyPalette, GIFEncoder, quantize } =
  typeof gifenc.GIFEncoder === 'function' ? gifenc : gifenc.default;

// A story step's picture: the window the step is drawn in, the outline the browser overlays, the caption
// strip below it and the GIF the shots become. The caption is agent text, so it is escaped, never part of
// an attribute, and drawn on a page of 10db's own rather than on the signed-in app.

export const GIF_WIDTH = 800;
export const GIF_HEIGHT = 500;
/** A step GIF over this many bytes is not kept. The caller compares; this module only encodes. */
export const GIF_MAX_BYTES = 3_000_000;
export const STEP_FRAME_MS = 1_400;
export const RESULT_FRAME_MS = 2_200;
/** Room kept around a target inside its window, in CSS pixels. */
export const ZOOM_PAD = 24;

/** A rectangle in CSS pixels. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The frames differ in size, or there are none. */
export class StepGifError extends Error {
  override readonly name = 'StepGifError';
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

/**
 * The part of the viewport a step's picture shows. A target's box padded, at least GIF_WIDTH x
 * GIF_HEIGHT at 16:10 around its centre (more when the box is bigger), moved, never shrunk, to lie
 * inside the viewport and cut to it last. No target is the largest 16:10 window the viewport holds,
 * centred, so every frame of a story is the same shape. A viewport under the GIF size is the whole
 * viewport. Whole CSS pixels.
 */
export function zoomWindow(target: Box | null, viewport: ScreenViewport): Box {
  const whole: Box = { x: 0, y: 0, width: viewport.width, height: viewport.height };
  if (viewport.width < GIF_WIDTH || viewport.height < GIF_HEIGHT) return whole;
  if (target === null) {
    const wide = viewport.width / viewport.height > GIF_WIDTH / GIF_HEIGHT;
    const width = wide ? Math.round((viewport.height * GIF_WIDTH) / GIF_HEIGHT) : viewport.width;
    const height = wide ? viewport.height : Math.round((viewport.width * GIF_HEIGHT) / GIF_WIDTH);
    return {
      x: Math.round((viewport.width - width) / 2),
      y: Math.round((viewport.height - height) / 2),
      width,
      height,
    };
  }
  let width = Math.max(GIF_WIDTH, target.width + 2 * ZOOM_PAD);
  let height = Math.max(GIF_HEIGHT, target.height + 2 * ZOOM_PAD);
  if (width / height > GIF_WIDTH / GIF_HEIGHT) height = (width * GIF_HEIGHT) / GIF_WIDTH;
  else width = (height * GIF_WIDTH) / GIF_HEIGHT;
  // An oversized target gets the largest 16:10 window the viewport holds, never a clipped side.
  const scale = Math.min(1, viewport.width / width, viewport.height / height);
  width = Math.round(width * scale);
  height = Math.round(height * scale);
  const centreX = target.x + target.width / 2;
  const centreY = target.y + target.height / 2;
  return {
    x: Math.round(clamp(centreX - width / 2, 0, viewport.width - width)),
    y: Math.round(clamp(centreY - height / 2, 0, viewport.height - height)),
    width,
    height,
  };
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeText = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/** A CSS length: a finite number to two places, so no text reaches a style. */
const px = (value: number): string => `${Number.isFinite(value) ? value.toFixed(2) : '0'}px`;

const OUTLINE_GAP = 4;

/** Fixed-position HTML for a pink outline around `target`, for `page.screencast.showOverlay`. */
export function outlineHtml(target: Box): string {
  return (
    `<div style="position:fixed;left:${px(target.x - OUTLINE_GAP)};top:${px(target.y - OUTLINE_GAP)};` +
    `width:${px(target.width + 2 * OUTLINE_GAP)};height:${px(target.height + 2 * OUTLINE_GAP)};` +
    'border:3px solid #ff3b6b;border-radius:8px;box-sizing:border-box;pointer-events:none"></div>'
  );
}

/** The size of every frame's page picture in a story: the GIF's, or a smaller viewport's own. */
export function frameSize(viewport: ScreenViewport): {
  readonly width: number;
  readonly height: number;
} {
  return viewport.width < GIF_WIDTH || viewport.height < GIF_HEIGHT
    ? { width: viewport.width, height: viewport.height }
    : { width: GIF_WIDTH, height: GIF_HEIGHT };
}

/**
 * A page of 10db's own that shows frame `at` of a story over its caption: the strip sits below the
 * picture, so it hides nothing on it. Every caption is laid out in the one strip and only the frame's own
 * shows, so the longest sets the height and all frames are one size. Frame 0 is the result.
 */
export function captionedFrameHtml(input: {
  readonly png: Uint8Array;
  readonly at: number;
  readonly captions: readonly string[];
  readonly size: { readonly width: number; readonly height: number };
}): string {
  const { size, captions } = input;
  const strips = captions.map((caption, i) => {
    const label = i === 0 ? 'Result' : `${String(i)}/${String(captions.length - 1)}`;
    return `<p${i === input.at ? ' class="now"' : ''}><span>${label}</span>${escapeText(caption)}</p>`;
  });
  return (
    '<!doctype html><meta charset="utf-8"><style>' +
    `body{margin:0;width:${px(size.width)};background:#0a0e14;color:#fff;` +
    'font:600 17px/24px -apple-system,Helvetica,Arial,sans-serif}' +
    `img{display:block;width:${px(size.width)};height:${px(size.height)}}` +
    'div{display:grid;align-items:center}' +
    'p{grid-area:1/1;margin:0;padding:10px 14px;overflow-wrap:anywhere;visibility:hidden}' +
    'p.now{visibility:visible}span{opacity:.65;margin-right:10px}</style>' +
    `<img src="data:image/png;base64,${Buffer.from(input.png).toString('base64')}">` +
    `<div>${strips.join('')}</div>`
  );
}

/** Area-averaging weights of the source span that output cell `index` covers. */
function* coverage(index: number, ratio: number, sourceSize: number): Generator<[number, number]> {
  const start = index * ratio;
  const end = Math.min((index + 1) * ratio, sourceSize);
  for (let at = Math.floor(start); at < end; at += 1) {
    const weight = Math.min(at + 1, end) - Math.max(at, start);
    if (weight > 0) yield [at, weight / ratio];
  }
}

/** `picture` scaled to `width` x `height` by area averaging. */
function scaleDown(picture: DecodedPicture, width: number, height: number): Uint8Array {
  if (picture.width === width && picture.height === height) return picture.data;
  const ratioX = picture.width / width;
  const ratioY = picture.height / height;
  // Horizontal pass into floats, then the vertical pass.
  const across = new Float32Array(width * picture.height * 4);
  for (let y = 0; y < picture.height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (const [source, weight] of coverage(x, ratioX, picture.width)) {
        for (let c = 0; c < 4; c += 1) {
          const into = (y * width + x) * 4 + c;
          across[into] =
            (across[into] ?? 0) +
            (picture.data[(y * picture.width + source) * 4 + c] ?? 0) * weight;
        }
      }
    }
  }
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sums = [0, 0, 0, 0];
      for (const [source, weight] of coverage(y, ratioY, picture.height)) {
        for (let c = 0; c < 4; c += 1) {
          sums[c] = (sums[c] ?? 0) + (across[(source * width + x) * 4 + c] ?? 0) * weight;
        }
      }
      for (let c = 0; c < 4; c += 1) out[(y * width + x) * 4 + c] = Math.round(sums[c] ?? 0);
    }
  }
  return out;
}

/**
 * A looping GIF of `frames`, the first (the result) held RESULT_FRAME_MS and the rest STEP_FRAME_MS.
 * Each frame is scaled to GIF_WIDTH wide (a narrower frame keeps its width); the frames must then
 * all be the same size.
 */
export function stepGif(frames: readonly DecodedPicture[]): Uint8Array {
  const first = frames[0];
  if (first === undefined) throw new StepGifError('A step GIF needs at least one frame');
  const sizes = frames.map((frame) => {
    const width = Math.min(GIF_WIDTH, frame.width);
    const scaled = Math.max(1, Math.round((frame.height * width) / frame.width));
    // Opposite fractional CSS edges can round to 499 and 501 in a single 16:10 story.
    const height = width === GIF_WIDTH && Math.abs(scaled - GIF_HEIGHT) <= 1 ? GIF_HEIGHT : scaled;
    return { width, height };
  });
  const width = sizes[0]?.width ?? 0;
  const height = sizes[0]?.height ?? 0;
  if (sizes.some((size) => size.width !== width || size.height !== height))
    throw new StepGifError('The frames of a step GIF differ in size');
  const gif = GIFEncoder();
  frames.forEach((frame, i) => {
    const data = scaleDown(frame, width, height);
    const palette = quantize(data, 256);
    gif.writeFrame(applyPalette(data, palette), width, height, {
      palette,
      delay: i === 0 ? RESULT_FRAME_MS : STEP_FRAME_MS,
      repeat: 0,
    });
  });
  gif.finish();
  return gif.bytes();
}
