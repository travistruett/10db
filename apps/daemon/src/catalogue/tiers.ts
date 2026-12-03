import { ModelStatus, ModelTier } from '@10db/contracts';
import { MAKER_LINES } from './maker-lines';
import type { CatalogueModel } from './source';

/** A model at this share of the maker's top output price or more is Frontier, so two listings of one model stay together. */
const FRONTIER_FROM = 0.9;
/** A model at this share of the maker's top output price or more, below the top band, is Capable. */
const CAPABLE_FROM = 0.3;
/** A model at this share of the maker's top output price or less is Efficient. */
const EFFICIENT_UP_TO = 0.1;

export interface DerivedTier {
  tier: ModelTier | null;
  status: ModelStatus;
}

/** A model with a maker and a price, the only kind that can be ranked. */
type Ranked = CatalogueModel & { maker: string; outputPrice: number };

const rankable = (m: CatalogueModel): m is Ranked =>
  m.maker !== null && m.outputPrice !== null && m.outputPrice > 0;

/**
 * Rungs for the offered models, from the whole catalogue. A model is Superseded when its family has a newer
 * model anywhere in `models`, offered or not. For a maker whose lines `MAKER_LINES` names, a model in a named
 * family takes the family's rung; one in an unnamed family released before the newest named model is a legacy
 * line and Superseded, and a newer one is a new line, ranked by price against the top named price. Any other
 * maker is ranked by price against its most expensive model left. A model with no price is Unknown and a
 * deprecated one is Retired; neither is ranked.
 */
export function deriveTiers(
  models: readonly CatalogueModel[],
  offered: ReadonlySet<string>,
): Map<string, DerivedTier> {
  const result = new Map<string, DerivedTier>();
  const live: Ranked[] = [];
  for (const m of models) {
    if (!offered.has(m.id)) continue;
    if (m.deprecated) result.set(m.id, { tier: null, status: ModelStatus.Retired });
    else if (rankable(m)) live.push(m);
    else result.set(m.id, { tier: null, status: ModelStatus.Unknown });
  }

  const familyKey = (m: CatalogueModel): string => JSON.stringify([m.maker, m.family]);
  const newest = new Map<string, string>();
  for (const m of models) {
    if (m.family === null || m.releaseDate === null) continue;
    const seen = newest.get(familyKey(m));
    if (seen === undefined || m.releaseDate > seen) newest.set(familyKey(m), m.releaseDate);
  }
  const isNewestOfFamily = (m: CatalogueModel): boolean => {
    const latest = m.family === null ? undefined : newest.get(familyKey(m));
    return latest === undefined || m.releaseDate === null || m.releaseDate >= latest;
  };

  // Per named maker: the newest release and the top output price among the named families' newest models.
  const named = new Map<string, { released: string; top: number }>();
  for (const m of models) {
    if (m.maker === null || m.family === null || m.deprecated || !isNewestOfFamily(m)) continue;
    if (MAKER_LINES[m.maker]?.[m.family] === undefined) continue;
    const seen = named.get(m.maker) ?? { released: '', top: 0 };
    named.set(m.maker, {
      released:
        m.releaseDate !== null && m.releaseDate > seen.released ? m.releaseDate : seen.released,
      top: Math.max(seen.top, m.outputPrice ?? 0),
    });
  }

  const toRank: Ranked[] = [];
  for (const m of live) {
    if (!isNewestOfFamily(m)) {
      result.set(m.id, { tier: null, status: ModelStatus.Superseded });
      continue;
    }
    const lines = MAKER_LINES[m.maker];
    const line = m.family === null ? undefined : lines?.[m.family];
    if (line !== undefined) {
      result.set(m.id, { tier: line.tier, status: ModelStatus.Current });
      continue;
    }
    const anchor = named.get(m.maker);
    if (anchor !== undefined && m.releaseDate !== null && m.releaseDate <= anchor.released) {
      result.set(m.id, { tier: null, status: ModelStatus.Superseded });
      continue;
    }
    toRank.push(m);
  }

  const topByMaker = new Map<string, number>();
  for (const m of toRank) {
    topByMaker.set(m.maker, Math.max(topByMaker.get(m.maker) ?? 0, m.outputPrice));
  }
  for (const m of toRank) {
    const top = named.get(m.maker)?.top ?? topByMaker.get(m.maker) ?? m.outputPrice;
    const share = m.outputPrice / top;
    const tier =
      share >= FRONTIER_FROM
        ? ModelTier.Frontier
        : share >= CAPABLE_FROM
          ? ModelTier.Capable
          : share <= EFFICIENT_UP_TO
            ? ModelTier.Efficient
            : ModelTier.Balanced;
    result.set(m.id, { tier, status: ModelStatus.Current });
  }
  return result;
}
