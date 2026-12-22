import {
  PictureVerdict,
  ScreenKind,
  type RoutePictureVerdict,
  type TaskScreenId,
} from '@10db/contracts';
import type { TaskScreenRow } from '@10db/db';
import { ariaWords } from './aria-caption';
import { declaredTexts, liveMasks } from './live-text';
import { comparePictures, decodePicture } from './picture-diff';

// What a task's pictures came to, route by route, made once when its after capture ends (spec
// ~/Agents/notes/10db/specs/2026-11-30-10db-pictures-that-show-the-change-design.md §2.3, §2.4): the first
// settled before of a route against its newest after, in the viewport and theme the route was first
// pictured in. Every destination reads the stored result; none pairs pictures itself.

export interface TaskVerdicts {
  /** The task's newest after. */
  readonly afterId: TaskScreenId;
  readonly routes: RoutePictureVerdict[];
}

/** Reads a stored picture's file; throws when it is gone. */
export type PictureReader = (storedPath: string) => Uint8Array;

export const sameLook = (
  a: Pick<TaskScreenRow, 'viewport' | 'theme'>,
  b: Pick<TaskScreenRow, 'viewport' | 'theme'>,
): boolean =>
  a.viewport.width === b.viewport.width &&
  a.viewport.height === b.viewport.height &&
  a.theme === b.theme;

type Look = Pick<TaskScreenRow, 'viewport' | 'theme'>;

/** Prefer the original comparison while available, then use the first current combination. */
export function currentLook(first: Look | undefined, available: readonly Look[]): Look | undefined {
  return first !== undefined && available.some((row) => sameLook(row, first))
    ? first
    : available[0];
}

/**
 * Whether a before may judge a change: the page was ready when it was shot, it was checked (it carries the
 * page time its shot read, which a picture taken before readiness was checked lacks) and, when the task's run
 * is known, it was taken after that run began, so it shows the app as the task found it.
 */
export function usableBefore(
  row: Pick<TaskScreenRow, 'kind' | 'settled' | 'pageTime' | 'createdAt'>,
  runStart: string | undefined,
): boolean {
  return (
    row.kind === ScreenKind.Before &&
    row.settled &&
    row.pageTime !== null &&
    (runStart === undefined || row.createdAt >= runStart)
  );
}

/**
 * A route's first usable before and its settled after of one look (a viewport and theme), for the afters
 * shot since `since`: what is compared, null when it has either missing. Within a capture and its retry, a
 * settled after beats a newer one that was not.
 */
export function lookPair(
  rows: readonly TaskScreenRow[],
  route: string,
  look: Pick<TaskScreenRow, 'viewport' | 'theme'>,
  since = '',
  runStart?: string,
): { readonly before: TaskScreenRow; readonly after: TaskScreenRow } | null {
  const same = rows.filter((r) => r.route === route && sameLook(r, look));
  const after = same.findLast(
    (r) => r.kind === ScreenKind.After && r.settled && r.createdAt >= since,
  );
  const before = same.find((r) => usableBefore(r, runStart));
  return before === undefined || after === undefined ? null : { before, after };
}

/** Whether the words of a settled before and after differ (a change that words nothing is none, and live text is set aside); false when either was kept without its text. */
export const textChanged = (before: TaskScreenRow, after: TaskScreenRow): boolean =>
  before.ariaText !== null &&
  after.ariaText !== null &&
  ariaWords(before.ariaText, after.ariaText, {
    before: declaredTexts(before.liveBoxes, after.liveBoxes),
    after: declaredTexts(after.liveBoxes, before.liveBoxes),
  }).length > 0;

/** What the live-text rule set aside for a pair: the words (lines that changed alike) and the masked boxes. */
export function liveSetAside(
  before: TaskScreenRow,
  after: TaskScreenRow,
): { readonly lines: number; readonly masks: number } {
  const masks = liveMasks(before.liveBoxes, after.liveBoxes, after.viewport).length;
  if (before.ariaText === null || after.ariaText === null) return { lines: 0, masks };
  const all = ariaWords(before.ariaText, after.ariaText).length;
  return {
    lines: Math.max(
      0,
      all -
        ariaWords(before.ariaText, after.ariaText, {
          before: declaredTexts(before.liveBoxes, after.liveBoxes),
          after: declaredTexts(after.liveBoxes, before.liveBoxes),
        }).length,
    ),
    masks,
  };
}

/** Why a route has no usable before, given the befores it has (none usable). */
function whyNoBefore(befores: readonly TaskScreenRow[]): string {
  if (befores.length === 0) return 'no before was taken';
  if (befores.every((r) => !r.settled)) return 'its before was still loading';
  if (befores.some((r) => r.settled && r.pageTime === null))
    return 'its before was never checked for readiness';
  return "its before was taken before the task's run";
}

/**
 * The verdicts of a task's before and after rows (oldest first, settled or not), for the routes shot since
 * `since` (the start of the capture, or of its first try, that just ended): a reopened task is not judged
 * again for routes it did not shoot. Null when no route was shot since. A route whose pictures cannot be
 * read or compared still gets a verdict, saying why, so nothing waits on it for good. `runStart`, when
 * given, is when the task's run began: a before older than it is not used.
 */
export function taskVerdicts(
  rows: readonly TaskScreenRow[],
  read: PictureReader,
  since = '',
  runStart?: string,
): TaskVerdicts | null {
  const shot = rows.filter((r) => r.kind === ScreenKind.After && r.createdAt >= since);
  const newestAfter = shot.at(-1);
  if (newestAfter === undefined) return null;
  const routes: RoutePictureVerdict[] = [];
  for (const route of new Set(shot.map((r) => r.route))) {
    const first = rows.find((r) => r.route === route);
    const current = shot.filter((r) => r.route === route);
    const look = currentLook(first, current);
    if (look === undefined) continue;
    const same = rows.filter((r) => r.route === route && sameLook(r, look));
    // Within a capture and its retry, a settled after beats a newer one that was not.
    const afters = same.filter((r) => r.kind === ScreenKind.After && r.createdAt >= since);
    const after = afters.findLast((r) => r.settled) ?? afters.at(-1);
    if (after === undefined) continue;
    const verdict = (
      kind: PictureVerdict,
      beforeId: TaskScreenId | null,
      reason: string | null,
      pixels = 0,
      clusters = 0,
    ): RoutePictureVerdict => ({
      route,
      viewport: look.viewport,
      theme: look.theme,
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
      const before = befores.find((r) => usableBefore(r, runStart));
      if (before === undefined)
        routes.push(verdict(PictureVerdict.AfterOnly, null, whyNoBefore(befores)));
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
  // A change in the words with none in the pixels is still a change.
  const words = textChanged(before, after);
  const wordsOnly = (pixels = 0): RoutePictureVerdict =>
    verdict(PictureVerdict.Changed, before.id, 'its text changed', pixels, 0);
  if (before.sha256 === after.sha256)
    return words ? wordsOnly() : verdict(PictureVerdict.Same, before.id, null);
  let decodedAfter;
  try {
    decodedAfter = decodePicture(read(after.storedPath));
  } catch {
    return verdict(PictureVerdict.Unsettled, null, 'its after picture could not be read');
  }
  try {
    const result = comparePictures(
      decodePicture(read(before.storedPath)),
      decodedAfter,
      new Set([...before.motionCells, ...after.motionCells]),
      liveMasks(before.liveBoxes, after.liveBoxes, decodedAfter),
    );
    switch (result.kind) {
      case 'same':
        return words
          ? wordsOnly(result.pixels)
          : verdict(PictureVerdict.Same, before.id, null, result.pixels);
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
