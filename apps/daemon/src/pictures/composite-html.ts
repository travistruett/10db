import { BAND_GAP, type Box, type Outline } from './change-crop';

// The page the pictures browser draws a changed route's one image from (`PageCamera.drawHtml`: no script,
// no reach, `data:` images only): the before over the after (side by side when the part shown is tall and
// narrow), a label strip on each, the change outlined, and the caption above. A long page is shown as the rows
// round its changes, a divider between them, and a note below when changes further down are not among them. A
// composite larger than one draw is scaled down to fit it.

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
/** The note below the panels when changes lie beyond the rows drawn: room for two lines on a narrow page. */
const OMITTED_HEIGHT = 44;
const OMITTED_NOTE = 'More changes further down the page are not shown';
/** The widest the two panels stand side by side: wider, and each is too small to read in a preview. */
const SIDE_MAX_WIDTH = 1200;

/** One side of the composite: the page's PNG as a `data:` URL, and its size. */
export interface CompositeSide {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

export interface CompositeInput {
  readonly before: CompositeSide;
  readonly after: CompositeSide;
  /** The rows of the page shown, of one width, and the changed boxes in them, in page pixels. */
  readonly bands: readonly Box[];
  readonly outlines: readonly Outline[];
  /** Whether changes lie beyond the rows shown, which the image then says. */
  readonly omitted: boolean;
  readonly caption: string | null;
}

/** What `compositeHtml` makes: the page, and the viewport to draw it in. */
export interface CompositeDraw {
  readonly html: string;
  readonly viewport: { readonly width: number; readonly height: number };
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The bracket's width, and how far it stands from the panel. */
const BRACKET_WIDTH = 6;
const BRACKET_OFFSET = 9;

/** A page's picture, held once for every row drawn from it. */
const source = (id: string, side: CompositeSide): string =>
  `<svg width="0" height="0" style="position:absolute"><defs><image id="${id}" href="${side.dataUrl}" width="${String(side.width)}" height="${String(side.height)}"/></defs></svg>`;

/**
 * One labelled panel at (`left`, `top`): the strip, then each row of the page's picture (`picture`, a `source`)
 * with its outlines: solid on the after, dashed and faint on the before. An outline that covers much of the
 * panel is a bracket in the margin to its left, over its height.
 */
function panel(
  label: string,
  picture: string,
  { bands, outlines }: Pick<CompositeInput, 'bands' | 'outlines'>,
  left: number,
  top: number,
  solid: boolean,
): string {
  const colour = solid ? '#e11d48' : 'rgba(225,29,72,0.4)';
  const width = bandWidth(bands);
  let y = top + LABEL_HEIGHT;
  const rows = bands.map((band, i) => {
    const divider =
      i === 0
        ? ''
        : `<div style="position:absolute;left:${String(left)}px;top:${String(y + BAND_GAP / 2 - 1)}px;width:${String(width)}px;border-top:2px dashed #9ca3af"></div>`;
    if (i > 0) y += BAND_GAP;
    const within = outlines.filter((o) => o.y >= band.y && o.y < band.y + band.height);
    const rects = within
      .filter((o) => !o.bracket)
      .map(
        (o) =>
          `<div style="position:absolute;left:${String(o.x - band.x - OUTLINE_GROW)}px;top:${String(o.y - band.y - OUTLINE_GROW)}px;width:${String(o.width + 2 * OUTLINE_GROW)}px;height:${String(o.height + 2 * OUTLINE_GROW)}px;box-sizing:border-box;border:3px ${solid ? 'solid' : 'dashed'} ${colour}${solid ? ';box-shadow:0 0 0 1px #fff' : ''}"></div>`,
      )
      .join('');
    const brackets = within
      .filter((o) => o.bracket)
      .map(
        (o) =>
          `<div style="position:absolute;left:${String(left - BRACKET_OFFSET)}px;top:${String(y + o.y - band.y)}px;width:${String(BRACKET_WIDTH)}px;height:${String(o.height)}px;background:${colour}"></div>`,
      )
      .join('');
    const row =
      `<div style="position:absolute;left:${String(left)}px;top:${String(y)}px;width:${String(band.width)}px;height:${String(band.height)}px;overflow:hidden;background:repeating-linear-gradient(45deg,#e5e7eb,#e5e7eb 8px,#f3f4f6 8px,#f3f4f6 16px)">` +
      `<svg width="${String(band.width)}" height="${String(band.height)}" viewBox="${String(band.x)} ${String(band.y)} ${String(band.width)} ${String(band.height)}" style="position:absolute;left:0;top:0;display:block"><use href="#${picture}"/></svg>` +
      `${rects}</div>`;
    y += band.height;
    return `${divider}${row}${brackets}`;
  });
  return (
    `<div style="position:absolute;left:${String(left)}px;top:${String(top)}px;width:${String(width)}px;height:${String(LABEL_HEIGHT)}px;line-height:${String(LABEL_HEIGHT)}px;background:#1f2937;color:#fff;font:600 15px system-ui,sans-serif;text-indent:10px">${escapeHtml(label)}</div>` +
    rows.join('')
  );
}

const bandWidth = (bands: readonly Box[]): number => Math.max(0, ...bands.map((b) => b.width));

/**
 * The composite's page and the viewport to draw it in. The rows shown are stacked, before over after, unless they
 * are taller than wide and narrow enough for the two to sit side by side. The whole is scaled down to fit one draw
 * and never up.
 */
export function compositeHtml(input: CompositeInput): CompositeDraw {
  const { bands, caption } = input;
  const shownWidth = bandWidth(bands);
  const shownHeight =
    bands.reduce((sum, b) => sum + b.height, 0) + BAND_GAP * Math.max(0, bands.length - 1);
  const side = shownHeight > shownWidth && 2 * shownWidth + GAP <= SIDE_MAX_WIDTH;
  const captionHeight = caption === null ? 0 : CAPTION_HEIGHT;
  const contentWidth = side ? 2 * shownWidth + GAP : shownWidth;
  const panelsHeight = side ? LABEL_HEIGHT + shownHeight : 2 * (LABEL_HEIGHT + shownHeight) + GAP;
  const contentHeight = panelsHeight + (input.omitted ? OMITTED_HEIGHT : 0);
  const width = Math.max(MIN_DRAW, contentWidth + 2 * MARGIN);
  const height = Math.max(MIN_DRAW, captionHeight + contentHeight + 2 * MARGIN);
  const scale = Math.min(1, MAX_DRAW_WIDTH / width, MAX_DRAW_HEIGHT / height);
  const top = MARGIN + captionHeight;
  const panels =
    source('before', input.before) +
    source('after', input.after) +
    panel('Before', 'before', input, MARGIN, top, false) +
    panel(
      'After',
      'after',
      input,
      side ? MARGIN + shownWidth + GAP : MARGIN,
      side ? top : top + LABEL_HEIGHT + shownHeight + GAP,
      true,
    );
  const captionHtml =
    caption === null
      ? ''
      : `<div style="position:absolute;left:${String(MARGIN)}px;top:${String(MARGIN)}px;width:${String(contentWidth)}px;height:${String(CAPTION_HEIGHT - GAP)}px;line-height:${String(CAPTION_HEIGHT - GAP)}px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:#111827;font:600 20px system-ui,sans-serif">${escapeHtml(caption)}</div>`;
  const omittedHtml = input.omitted
    ? `<div style="position:absolute;left:${String(MARGIN)}px;top:${String(top + panelsHeight)}px;width:${String(contentWidth)}px;height:${String(OMITTED_HEIGHT)}px;line-height:${String(OMITTED_HEIGHT / 2)}px;overflow:hidden;color:#4b5563;font-size:15px;font-weight:600;font-family:system-ui,sans-serif">${OMITTED_NOTE}</div>`
    : '';
  const html =
    `<style>html,body{margin:0;background:#fff;overflow:hidden}</style>` +
    `<div style="position:relative;width:${String(width)}px;height:${String(height)}px;transform:scale(${String(scale)});transform-origin:0 0;background:#fff">` +
    `${captionHtml}${panels}${omittedHtml}</div>`;
  return {
    html,
    viewport: {
      width: Math.min(MAX_DRAW_WIDTH, Math.max(MIN_DRAW, Math.ceil(width * scale))),
      height: Math.min(MAX_DRAW_HEIGHT, Math.max(MIN_DRAW, Math.ceil(height * scale))),
    },
  };
}
