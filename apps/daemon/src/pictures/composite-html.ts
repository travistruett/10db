import type { Box } from './change-crop';

// The page the pictures browser draws a changed route's one image from (`PageCamera.drawHtml`: no script,
// no reach, `data:` images only): the before over the after (side by side when the part shown is tall), a
// label strip on each, the change outlined, and the caption above. A composite larger than one draw is scaled
// down to fit it.

/** The largest draw the browser makes (`ScreenViewport`'s limits). */
export const MAX_DRAW_WIDTH = 3840;
export const MAX_DRAW_HEIGHT = 2400;
/** The smallest draw (`ScreenViewport`'s minimum). */
const MIN_DRAW = 320;

const MARGIN = 12;
const GAP = 12;
const LABEL_HEIGHT = 28;
const CAPTION_HEIGHT = 44;
const OUTLINE_GROW = 4;

/** One side of the composite: the page's PNG as a `data:` URL, and its size. */
export interface CompositeSide {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

export interface CompositeInput {
  readonly before: CompositeSide;
  readonly after: CompositeSide;
  /** The part of the page shown, and the changed boxes in it, in page pixels. */
  readonly box: Box;
  readonly outlines: readonly Box[];
  readonly caption: string | null;
}

/** What `compositeHtml` makes: the page, and the viewport to draw it in. */
export interface CompositeDraw {
  readonly html: string;
  readonly viewport: { readonly width: number; readonly height: number };
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One labelled panel at (`left`, `top`): the strip, then the part of the page's picture, clipped, with its outlines. */
function panel(
  label: string,
  side: CompositeSide,
  { box, outlines }: Pick<CompositeInput, 'box' | 'outlines'>,
  left: number,
  top: number,
): string {
  const rects = outlines
    .map(
      (o) =>
        `<div style="position:absolute;left:${String(o.x - box.x - OUTLINE_GROW)}px;top:${String(o.y - box.y - OUTLINE_GROW)}px;width:${String(o.width + 2 * OUTLINE_GROW)}px;height:${String(o.height + 2 * OUTLINE_GROW)}px;box-sizing:border-box;border:3px solid #e11d48;box-shadow:0 0 0 1px #fff"></div>`,
    )
    .join('');
  return (
    `<div style="position:absolute;left:${String(left)}px;top:${String(top)}px;width:${String(box.width)}px;height:${String(LABEL_HEIGHT)}px;line-height:${String(LABEL_HEIGHT)}px;background:#1f2937;color:#fff;font:600 15px system-ui,sans-serif;text-indent:10px">${escapeHtml(label)}</div>` +
    `<div style="position:absolute;left:${String(left)}px;top:${String(top + LABEL_HEIGHT)}px;width:${String(box.width)}px;height:${String(box.height)}px;overflow:hidden;background:repeating-linear-gradient(45deg,#e5e7eb,#e5e7eb 8px,#f3f4f6 8px,#f3f4f6 16px)">` +
    `<img src="${side.dataUrl}" width="${String(side.width)}" height="${String(side.height)}" style="position:absolute;left:${String(-box.x)}px;top:${String(-box.y)}px;max-width:none;display:block" alt="">` +
    `${rects}</div>`
  );
}

/**
 * The composite's page and the viewport to draw it in. The part shown is stacked, before over after, unless it is
 * taller than wide, when the two sit side by side. The whole is scaled down to fit one draw and never up.
 */
export function compositeHtml(input: CompositeInput): CompositeDraw {
  const { box, caption } = input;
  const side = box.height > box.width;
  const captionHeight = caption === null ? 0 : CAPTION_HEIGHT;
  const contentWidth = side ? 2 * box.width + GAP : box.width;
  const contentHeight = side ? LABEL_HEIGHT + box.height : 2 * (LABEL_HEIGHT + box.height) + GAP;
  const width = Math.max(MIN_DRAW, contentWidth + 2 * MARGIN);
  const height = Math.max(MIN_DRAW, captionHeight + contentHeight + 2 * MARGIN);
  const scale = Math.min(1, MAX_DRAW_WIDTH / width, MAX_DRAW_HEIGHT / height);
  const top = MARGIN + captionHeight;
  const panels = side
    ? panel('Before', input.before, input, MARGIN, top) +
      panel('After', input.after, input, MARGIN + box.width + GAP, top)
    : panel('Before', input.before, input, MARGIN, top) +
      panel('After', input.after, input, MARGIN, top + LABEL_HEIGHT + box.height + GAP);
  const captionHtml =
    caption === null
      ? ''
      : `<div style="position:absolute;left:${String(MARGIN)}px;top:${String(MARGIN)}px;width:${String(contentWidth)}px;height:${String(CAPTION_HEIGHT - GAP)}px;line-height:${String(CAPTION_HEIGHT - GAP)}px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:#111827;font:600 20px system-ui,sans-serif">${escapeHtml(caption)}</div>`;
  const html =
    `<style>html,body{margin:0;background:#fff;overflow:hidden}</style>` +
    `<div style="position:relative;width:${String(width)}px;height:${String(height)}px;transform:scale(${String(scale)});transform-origin:0 0;background:#fff">` +
    `${captionHtml}${panels}</div>`;
  return {
    html,
    viewport: {
      width: Math.min(MAX_DRAW_WIDTH, Math.max(MIN_DRAW, Math.ceil(width * scale))),
      height: Math.min(MAX_DRAW_HEIGHT, Math.max(MIN_DRAW, Math.ceil(height * scale))),
    },
  };
}
