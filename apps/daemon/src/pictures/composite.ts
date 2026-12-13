import {
  PictureVerdict,
  ScreenTheme,
  type ScreenViewport,
  type TaskScreenId,
} from '@10db/contracts';
import type { TaskScreenRow } from '@10db/db';
import { ariaCaption } from './aria-caption';
import { declaredTexts, liveMasks } from './live-text';
import { planCrop, type CropPlan } from './change-crop';
import { compositeHtml, type CompositeSide } from './composite-html';
import { comparePages, decodePicture, type DecodedPicture } from './picture-diff';
import { lookPair, sameLook, textChanged, type TaskVerdicts } from './verdict';

// The one image a changed route is posted as (spec
// ~/Agents/notes/10db/specs/2026-11-30-10db-pictures-that-show-the-change-design.md §3.1, §3.3): the route's whole-page
// before and after compared, what to show of them chosen (`planCrop`), the two drawn by the pictures browser
// into one picture with the caption above. The same change in several viewports or themes is drawn once, for
// the first of them, and the others are named.

/** One route's composite, before it is stored. */
export interface ComposedRoute {
  readonly afterId: TaskScreenId;
  readonly beforeId: TaskScreenId;
  readonly route: string;
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
  readonly png: Uint8Array;
  readonly caption: string | null;
  /** The other looks that changed the same way, in words ("same in dark and at 768"); null for none. */
  readonly alsoIn: string | null;
}

/** What composing reads and draws through. */
export interface CompositeIo {
  /** A stored picture's bytes by its hash; throws when the file is gone. */
  readonly readSha: (sha256: string) => Uint8Array;
  /** Draws the page in a browser of the viewport's size; null when it could not. */
  readonly draw: (
    html: string,
    viewport: { readonly width: number; readonly height: number },
  ) => Promise<Uint8Array | null>;
}

/** One look of a route that changed, with what it would show. */
interface Changed {
  readonly before: TaskScreenRow;
  readonly after: TaskScreenRow;
  readonly plan: CropPlan;
  readonly caption: string | null;
  /** What says two looks changed the same way. */
  readonly signature: string;
  readonly beforePicture: DecodedPicture;
  readonly afterPicture: DecodedPicture;
  /** The PNG bytes each picture was decoded from, kept so the draw reads nothing again. */
  readonly beforeBytes: Uint8Array;
  readonly afterBytes: Uint8Array;
}

/** The whole page of a row when it kept one that reads, else its viewport shot; with the bytes it came from. */
function pageOf(
  row: TaskScreenRow,
  io: CompositeIo,
): { readonly picture: DecodedPicture; readonly bytes: Uint8Array } {
  if (row.fullSha256 !== null)
    try {
      const bytes = io.readSha(row.fullSha256);
      return { picture: decodePicture(bytes), bytes };
    } catch {
      // The whole page is gone or will not decode: the viewport shot stands in.
    }
  const bytes = io.readSha(row.sha256);
  return { picture: decodePicture(bytes), bytes };
}

function changeOf(before: TaskScreenRow, after: TaskScreenRow, io: CompositeIo): Changed | null {
  const { picture: beforePicture, bytes: beforeBytes } = pageOf(before, io);
  const { picture: afterPicture, bytes: afterBytes } = pageOf(after, io);
  // The motion cells number the viewport's grid, so they apply to a page as wide as the viewport.
  const motion =
    beforePicture.width === before.viewport.width && afterPicture.width === after.viewport.width
      ? new Set([...before.motionCells, ...after.motionCells])
      : new Set<number>();
  const found = comparePages(
    beforePicture,
    afterPicture,
    motion,
    liveMasks(before.liveBoxes, after.liveBoxes, afterPicture),
  );
  const words = textChanged(before, after);
  if (found.clusters.length === 0 && !words) return null;
  const caption =
    words && before.ariaText !== null && after.ariaText !== null
      ? ariaCaption(before.ariaText, after.ariaText, {
          before: declaredTexts(before.liveBoxes, after.liveBoxes),
          after: declaredTexts(after.liveBoxes, before.liveBoxes),
        })
      : null;
  // Two looks changed alike when their words and the shape of their clusters agree, the shape as shares of the width.
  const share = (n: number): number => Math.round((n / found.width) * 20);
  const shape = found.clusters.map(
    (c) => `${String(share(c.x))},${String(share(c.width))},${String(c.height)}`,
  );
  return {
    before,
    after,
    plan: planCrop(found.clusters, found, before.viewport),
    caption,
    signature: `${caption ?? ''}|${String(found.clusters.length)}|${shape.join(';')}`,
    beforePicture,
    afterPicture,
    beforeBytes,
    afterBytes,
  };
}

const sideOf = (picture: DecodedPicture, png: Uint8Array): CompositeSide => ({
  dataUrl: `data:image/png;base64,${Buffer.from(png).toString('base64')}`,
  width: picture.width,
  height: picture.height,
});

/** The words for the looks that changed as `lead` did: "same in dark and at 768". */
export function alsoInWords(
  lead: Pick<TaskScreenRow, 'viewport' | 'theme'>,
  others: readonly Pick<TaskScreenRow, 'viewport' | 'theme'>[],
): string | null {
  if (others.length === 0) return null;
  const named = others.map((o) => {
    const theme =
      o.theme !== lead.theme
        ? o.theme === ScreenTheme.Default
          ? 'the default theme'
          : o.theme
        : null;
    const width =
      o.viewport.width !== lead.viewport.width ? `at ${String(o.viewport.width)}` : null;
    return [theme === null ? null : `in ${theme}`, width].filter((p) => p !== null).join(' ');
  });
  const list =
    named.length === 1
      ? (named[0] ?? '')
      : `${named.slice(0, -1).join(', ')} and ${named.at(-1) ?? ''}`;
  return `same ${list}`;
}

/**
 * The composites of a task's changed routes, one for each change (the same change in several looks of a route is
 * one). A route whose pictures cannot be read or drawn gets none: its raw pair is posted instead.
 */
export async function composeRoutes(
  rows: readonly TaskScreenRow[],
  verdicts: TaskVerdicts,
  since: string,
  io: CompositeIo,
  signal: AbortSignal,
  runStart?: string,
): Promise<ComposedRoute[]> {
  const composed: ComposedRoute[] = [];
  for (const verdict of verdicts.routes) {
    if (verdict.verdict !== PictureVerdict.Changed) continue;
    const looks = rows
      .filter((r) => r.route === verdict.route)
      .reduce<TaskScreenRow[]>(
        (all, r) => (all.some((a) => sameLook(a, r)) ? all : [...all, r]),
        [],
      )
      .sort((a, b) => Number(!sameLook(a, verdict)) - Number(!sameLook(b, verdict)));
    const changes: Changed[] = [];
    for (const look of looks) {
      const pair = lookPair(rows, verdict.route, look, since, runStart);
      if (pair === null) continue;
      try {
        const change = changeOf(pair.before, pair.after, io);
        if (change !== null) changes.push(change);
      } catch {
        // A look that cannot be read or compared is left out.
      }
    }
    // The verdict's own look is the route's first: a verdict that names a look with no change found still shows it.
    const groups = new Map<string, Changed[]>();
    for (const change of changes)
      groups.set(change.signature, [...(groups.get(change.signature) ?? []), change]);
    for (const [lead, ...others] of groups.values()) {
      if (lead === undefined) continue;
      signal.throwIfAborted();
      try {
        const { html, viewport } = compositeHtml({
          before: sideOf(lead.beforePicture, lead.beforeBytes),
          after: sideOf(lead.afterPicture, lead.afterBytes),
          bands: lead.plan.bands,
          outlines: lead.plan.outlines,
          omitted: lead.plan.omitted,
          caption: lead.caption,
        });
        const png = await io.draw(html, viewport);
        if (png === null) continue;
        composed.push({
          afterId: lead.after.id,
          beforeId: lead.before.id,
          route: verdict.route,
          viewport: lead.after.viewport,
          theme: lead.after.theme,
          png,
          caption: lead.caption,
          alsoIn: alsoInWords(
            lead.after,
            others.map((o) => o.after),
          ),
        });
      } catch (error) {
        // A stop ends the run; any other failure leaves only this change to its raw pair.
        if (signal.aborted) throw error;
      }
    }
  }
  return composed;
}
