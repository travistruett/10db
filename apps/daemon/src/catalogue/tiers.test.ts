import { ModelStatus, ModelTier } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import type { CatalogueModel } from './source';
import { deriveTiers } from './tiers';

function model(
  maker: string,
  family: string,
  id: string,
  releaseDate: string,
  outputPrice: number,
): CatalogueModel {
  return {
    provider: maker,
    id,
    name: id,
    maker,
    family,
    releaseDate,
    deprecated: false,
    inputPrice: outputPrice / 5,
    outputPrice,
    efforts: [],
  };
}

const luna = model('openai', 'gpt-luna', 'luna', '2026-06-01', 2);
const terra = model('openai', 'gpt-terra', 'terra', '2026-06-01', 10);
const sol = model('openai', 'gpt-sol', 'sol', '2026-06-01', 30);
const astra = model('openai', 'gpt-astra', 'astra', '2026-06-01', 60);
const deadPro = model('openai', 'gpt-pro', 'pro-old', '2026-01-01', 180);
const deadProNewer = model('openai', 'gpt-pro', 'pro-newer', '2026-03-01', 200);

const tierOf = (
  catalogue: readonly CatalogueModel[],
  offered: readonly CatalogueModel[],
  id: string,
) => deriveTiers(catalogue, new Set(offered.map((m) => m.id))).get(id);

describe('deriveTiers on a maker whose lines are named', () => {
  const all = [luna, terra, sol, astra, deadPro, deadProNewer];
  const offered = [luna, terra, sol, astra, deadPro];

  it('ranks a named family by its line, whatever a dead pricier model costs', () => {
    const tiers = deriveTiers(all, new Set(offered.map((m) => m.id)));
    expect(tiers.get('luna')).toEqual({ tier: ModelTier.Efficient, status: ModelStatus.Current });
    expect(tiers.get('terra')).toEqual({ tier: ModelTier.Balanced, status: ModelStatus.Current });
    expect(tiers.get('sol')).toEqual({ tier: ModelTier.Capable, status: ModelStatus.Current });
    expect(tiers.get('astra')).toEqual({ tier: ModelTier.Frontier, status: ModelStatus.Current });
  });

  it('supersedes an offered model whose family has a newer one nobody offers', () => {
    expect(tierOf(all, offered, 'pro-old')).toEqual({
      tier: null,
      status: ModelStatus.Superseded,
    });
  });

  it('supersedes an unnamed family released before the newest named line', () => {
    const legacy = model('openai', 'gpt-mini', 'mini', '2026-02-01', 5);
    expect(tierOf([...all, legacy], [...offered, legacy], 'mini')?.status).toBe(
      ModelStatus.Superseded,
    );
  });

  it('ranks an unnamed family released after them by price against the named top', () => {
    const fresh = model('openai', 'gpt-nova', 'nova', '2026-09-01', 30);
    expect(tierOf([...all, fresh], [...offered, fresh], 'nova')).toEqual({
      tier: ModelTier.Capable,
      status: ModelStatus.Current,
    });
  });
});
