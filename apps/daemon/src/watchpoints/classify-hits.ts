import {
  WatchpointChange,
  WatchpointLoudness,
  type Watchpoint,
  type WatchpointDetail,
  type WatchpointFileHit,
  type WatchpointHit,
} from '@10db/contracts';
import { classifyContract } from './contract-change';
import { classifySql } from './sql-change';

const DRIZZLE_META = /\/meta\/(?:_journal|\d+_snapshot)\.json$/;

/** The rule table for one file of a hit, or null when no table covers it (a drizzle snapshot, a test file). */
function classifyFile(hit: WatchpointHit, file: WatchpointFileHit): WatchpointChange | null {
  if (file.path.endsWith('.sql')) return classifySql(file);
  if (
    (hit.watchpoint.key === 'contracts' || file.path.includes('/contracts/')) &&
    file.path.endsWith('.ts')
  ) {
    return classifyContract(file);
  }
  return null;
}

/**
 * Whether a hit's change is risky, additive or unknown: the worst of its files. A file no rule table covers makes it unknown; a hit
 * with no covered file has no class.
 */
export function classifyHit(hit: WatchpointHit): WatchpointChange | undefined {
  if (!hit.files.some((f) => classifyFile(hit, f) !== null)) return undefined;
  // A file no table covers makes the hit unknown, so it is never quieted; only a drizzle snapshot or journal, which
  // changes with its migration and carries no risk of its own, is left out of the count.
  const verdicts = hit.files.flatMap((f) => {
    const change = classifyFile(hit, f);
    if (change !== null) return [change];
    return DRIZZLE_META.test(f.path) ? [] : [WatchpointChange.Unknown];
  });
  if (verdicts.includes(WatchpointChange.Risky)) return WatchpointChange.Risky;
  return verdicts.includes(WatchpointChange.Unknown)
    ? WatchpointChange.Unknown
    : WatchpointChange.Additive;
}

/**
 * Tags each hit with its change, and records an additive hit of a watchpoint that opted into "card only on risky
 * changes" as Show: an Activity notice, no card, no hold. Risky and unknown hits, and every hit of a watchpoint
 * that didn't opt in, keep the loudness they were matched with.
 */
export function classifyHits(
  detail: WatchpointDetail,
  watchpoints: readonly Pick<Watchpoint, 'key' | 'cardOnlyOnRisky'>[],
): WatchpointDetail {
  return {
    ...detail,
    hits: detail.hits.map((hit): WatchpointHit => {
      const change = classifyHit(hit);
      if (change === undefined) return hit;
      const optedIn = watchpoints.some((w) => w.key === hit.watchpoint.key && w.cardOnlyOnRisky);
      return optedIn && change === WatchpointChange.Additive
        ? { ...hit, change, watchpoint: { ...hit.watchpoint, loudness: WatchpointLoudness.Show } }
        : { ...hit, change };
    }),
  };
}
