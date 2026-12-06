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

// Files that change with their source and carry no risk of their own: drizzle's snapshots and a generated folder.
// A drizzle snapshot or journal sits in `<migrations>/meta/`, beside the .sql files it describes.
const DRIZZLE_META = /^(.*)\/meta\/(?:_journal|\d+_snapshot)\.json$/;
const GENERATED_CONTRACTS = 'packages/contracts/generated/';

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
  // A file no table covers makes the hit unknown, so it is never quieted. Only a derived file that travels with a
  // classed source file in this hit is left out of the count: a drizzle snapshot beside the .sql files of its own
  // migrations folder, or the contracts package's generated schemas beside a classed contracts source file.
  const sqlDirs = new Set(
    hit.files
      .filter((f) => f.path.endsWith('.sql'))
      .map((f) => f.path.split('/').slice(0, -1).join('/')),
  );
  const hasContractSource = hit.files.some(
    (f) => f.path.endsWith('.ts') && classifyFile(hit, f) !== null,
  );
  const verdicts = hit.files.flatMap((f) => {
    const change = classifyFile(hit, f);
    if (change !== null) return [change];
    const meta = DRIZZLE_META.exec(f.path)?.[1];
    const derived =
      (meta !== undefined && sqlDirs.has(meta)) ||
      (f.path.startsWith(GENERATED_CONTRACTS) && hasContractSource);
    return derived ? [] : [WatchpointChange.Unknown];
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
  onError: (key: string, error: unknown) => void = () => undefined,
): WatchpointDetail {
  return {
    ...detail,
    hits: detail.hits.map((hit): WatchpointHit => {
      let change: WatchpointChange | undefined;
      try {
        change = classifyHit(hit);
      } catch (error) {
        // One hit that can't be classed is unknown; the rest of the reading stands.
        onError(hit.watchpoint.key, error);
        return { ...hit, change: WatchpointChange.Unknown };
      }
      if (change === undefined) return hit;
      const optedIn = watchpoints.some((w) => w.key === hit.watchpoint.key && w.cardOnlyOnRisky);
      return optedIn && change === WatchpointChange.Additive
        ? { ...hit, change, watchpoint: { ...hit.watchpoint, loudness: WatchpointLoudness.Show } }
        : { ...hit, change };
    }),
  };
}
