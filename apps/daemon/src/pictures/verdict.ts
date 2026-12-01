import {
  PictureVerdict,
  ScreenKind,
  type RoutePictureVerdict,
  type TaskScreenId,
} from '@10db/contracts';
import type { TaskScreenRow } from '@10db/db';
import { comparePictures, decodePicture } from './picture-diff';

// What a task's pictures came to, route by route, made once when its after capture ends (spec
// docs/superpowers/specs/2026-11-30-10db-pictures-that-show-the-change-design.md §2.3, §2.4): the first
// settled before of a route against its newest after, in the viewport and theme the route was first
// pictured in. Every destination reads the stored result; none pairs pictures itself.

export interface TaskVerdicts {
  /** The task's newest after. */
  readonly afterId: TaskScreenId;
  readonly routes: RoutePictureVerdict[];
}

/** Reads a stored picture's file; throws when it is gone. */
export type PictureReader = (storedPath: string) => Uint8Array;

const sameLook = (a: TaskScreenRow, b: TaskScreenRow): boolean =>
  a.viewport.width === b.viewport.width &&
  a.viewport.height === b.viewport.height &&
  a.theme === b.theme;

/**
 * The verdicts of a task's before and after rows (oldest first, settled or not); null when it has no
 * after. A route whose pictures cannot be read or compared still gets one, saying why, so nothing waits
 * on it for good.
 */
export function taskVerdicts(
  rows: readonly TaskScreenRow[],
  read: PictureReader,
): TaskVerdicts | null {
  const newestAfter = rows.findLast((r) => r.kind === ScreenKind.After);
  if (newestAfter === undefined) return null;
  const routes: RoutePictureVerdict[] = [];
  for (const route of new Set(rows.map((r) => r.route))) {
    const first = rows.find((r) => r.route === route);
    if (first === undefined) continue;
    const same = rows.filter((r) => r.route === route && sameLook(r, first));
    const after = same.findLast((r) => r.kind === ScreenKind.After);
    if (after === undefined) continue;
    const verdict = (
      kind: PictureVerdict,
      beforeId: TaskScreenId | null,
      reason: string | null,
      pixels = 0,
      clusters = 0,
    ): RoutePictureVerdict => ({
      route,
      viewport: first.viewport,
      theme: first.theme,
      verdict: kind,
      beforeId,
      afterId: after.id,
      reason,
      pixels,
      clusters,
    });
    if (!after.settled)
      routes.push(verdict(PictureVerdict.Unsettled, null, after.settleReason ?? 'still loading'));
    else {
      const befores = same.filter((r) => r.kind === ScreenKind.Before);
      const before = befores.find((r) => r.settled);
      if (before === undefined)
        routes.push(
          verdict(
            PictureVerdict.AfterOnly,
            null,
            befores.length > 0 ? 'its before was still loading' : 'no before was taken',
          ),
        );
      else routes.push(compared(before, after, verdict, read));
    }
  }
  return { afterId: newestAfter.id, routes };
}

/** A settled before against a settled after: same file, same look, or changed. */
function compared(
  before: TaskScreenRow,
  after: TaskScreenRow,
  verdict: (
    kind: PictureVerdict,
    beforeId: TaskScreenId | null,
    reason: string | null,
    pixels?: number,
    clusters?: number,
  ) => RoutePictureVerdict,
  read: PictureReader,
): RoutePictureVerdict {
  if (before.sha256 === after.sha256) return verdict(PictureVerdict.Same, before.id, null);
  let afterBytes: Uint8Array;
  try {
    afterBytes = read(after.storedPath);
  } catch {
    return verdict(PictureVerdict.Unsettled, null, 'its after picture is gone');
  }
  try {
    const result = comparePictures(
      decodePicture(read(before.storedPath)),
      decodePicture(afterBytes),
      new Set([...before.motionCells, ...after.motionCells]),
    );
    switch (result.kind) {
      case 'same':
        return verdict(PictureVerdict.Same, before.id, null, result.pixels);
      case 'resized':
        return verdict(PictureVerdict.Changed, before.id, 'the page changed size');
      case 'changed':
        return verdict(
          PictureVerdict.Changed,
          before.id,
          null,
          result.pixels,
          result.clusters.length,
        );
    }
  } catch {
    return verdict(PictureVerdict.AfterOnly, null, 'its before could not be compared');
  }
}
