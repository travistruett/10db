import { WatchpointLoudness, type WatchpointDetail } from '@10db/contracts';

/**
 * A reading as a loop run records it: every hit is a Show hit and no read acts, so the builder is told in Activity
 * and no pull request holds. The reads keep their verdicts, so the Review's brief still carries the judge's concern.
 */
export function quietForLoop(detail: WatchpointDetail): WatchpointDetail {
  return {
    ...detail,
    hits: detail.hits.map((hit) => ({
      ...hit,
      watchpoint: { ...hit.watchpoint, loudness: WatchpointLoudness.Show },
    })),
    ...(detail.reads === undefined
      ? {}
      : { reads: detail.reads.map((read) => ({ ...read, acted: false })) }),
  };
}

/**
 * Why a loop run is reviewed: its change hit a watchpoint set to review, ask or hold. A Review hit is never read by a
 * fresh reviewer in a loop run, so it counts as an Ask hit does. Null when none did.
 */
export function loopReviewReason(detail: WatchpointDetail | null): string | null {
  const loud = (detail?.hits ?? []).filter(
    (hit) =>
      hit.watchpoint.loudness === WatchpointLoudness.Review ||
      hit.watchpoint.loudness === WatchpointLoudness.Ask ||
      hit.watchpoint.loudness === WatchpointLoudness.Hold,
  );
  return loud.length === 0
    ? null
    : `a watchpoint needs checking: ${loud.map((hit) => hit.watchpoint.label).join(', ')}`;
}
