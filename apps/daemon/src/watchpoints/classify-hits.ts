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
 * Whether a hit's change is risky, additive or unknown: the worst of its files that a rule table covers. A hit with no
 * covered file has no class.
 */
export function classifyHit(hit: WatchpointHit): WatchpointChange | undefined {
  const verdicts = hit.files.flatMap((f) => classifyFile(hit, f) ?? []);
  if (verdicts.length === 0) return undefined;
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
