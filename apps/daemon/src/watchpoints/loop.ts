import { WatchpointLoudness, type WatchpointDetail } from '@10db/contracts';

/**
 * A reading as a loop run records it: every hit is a Show hit, so the builder is told in Updates and no pull request
 * holds.
 */
export function quietForLoop(detail: WatchpointDetail): WatchpointDetail {
  return {
    ...detail,
    hits: detail.hits.map((hit) => ({
      ...hit,
      watchpoint: { ...hit.watchpoint, loudness: WatchpointLoudness.Show },
    })),
  };
}

/**
 * Why a loop run is reviewed: its change hit a watchpoint set to Review or Hold, which no fresh reviewer reads and no
 * card holds in a loop run. Null when none did.
 */
export function loopReviewReason(detail: WatchpointDetail | null): string | null {
  const loud = (detail?.hits ?? []).filter(
    (hit) =>
      hit.watchpoint.loudness === WatchpointLoudness.Review ||
      hit.watchpoint.loudness === WatchpointLoudness.Hold,
  );
  return loud.length === 0
    ? null
    : `a watchpoint needs checking: ${loud.map((hit) => hit.watchpoint.label).join(', ')}`;
}
