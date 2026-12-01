// What "the page is ready" means for a picture: nothing on it says it is busy, nothing in view animates
// forever, and, when the project names one, its ready selector is showing. The page is asked by one fixed
// script of 10db's own (`EVIDENCE_SCRIPT`), never by code the page or the project supplies; the rule over
// what it answers is pure.

/** Why a shot did not settle. */
export const SettleReason = {
  BusyMarker: 'busy marker',
  Animation: 'animation',
  ReadySelectorMissing: 'ready selector missing',
  StillChanging: 'still changing',
} as const;
export type SettleReason = (typeof SettleReason)[keyof typeof SettleReason];

/**
 * What marks a page as still loading: `aria-busy`, a progress bar with no value, and the loaders and
 * skeletons the common component libraries draw (Mantine, MUI, Ant, Chakra, shadcn, Tailwind).
 */
export const BUSY_SELECTORS: readonly string[] = [
  '[aria-busy="true"]',
  '[role="progressbar"]:not([aria-valuenow])',
  '.mantine-Skeleton-root',
  '.mantine-Loader-root',
  '.MuiSkeleton-root',
  '.MuiCircularProgress-indeterminate',
  '.MuiLinearProgress-indeterminate',
  '.ant-skeleton',
  '.ant-spin-spinning',
  '.chakra-skeleton',
  '.chakra-spinner',
  '[data-slot="skeleton"]',
  '.animate-pulse',
  '.animate-spin',
];

/** What the page's one fixed script answers. */
export interface PageEvidence {
  /** How many busy markers are showing. */
  readonly busyMarkers: number;
  /** How many animations that never end are running in view. */
  readonly infiniteAnimations: number;
  /** Whether the project's ready selector is showing; null when the project names none. */
  readonly readySelector: boolean | null;
}

/**
 * Why the page is not ready, or null when it is. A project's ready selector replaces the other two
 * checks: it has said what ready looks like.
 */
export function pageNotReady(evidence: PageEvidence): SettleReason | null {
  if (evidence.readySelector !== null)
    return evidence.readySelector ? null : SettleReason.ReadySelectorMissing;
  if (evidence.busyMarkers > 0) return SettleReason.BusyMarker;
  if (evidence.infiniteAnimations > 0) return SettleReason.Animation;
  return null;
}

/**
 * Runs in the page; answers `{ busy, infinite }`. An expression, since the daemon is typed without the
 * DOM. Only the fixed selector list is interpolated.
 */
export const EVIDENCE_SCRIPT = `(() => {
  const showing = (el) => {
    const style = getComputedStyle(el);
    return el.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  let busy = 0;
  for (const el of document.querySelectorAll(${JSON.stringify(BUSY_SELECTORS.join(','))})) {
    if (showing(el)) busy += 1;
  }
  let infinite = 0;
  for (const animation of document.getAnimations()) {
    if (animation.playState !== 'running' || animation.effect === null) continue;
    if (animation.effect.getComputedTiming().iterations !== Infinity) continue;
    const target = animation.effect.target;
    if (target === null) continue;
    const box = target.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 &&
        box.top < innerHeight && box.left < innerWidth) infinite += 1;
  }
  return { busy, infinite };
})()`;
