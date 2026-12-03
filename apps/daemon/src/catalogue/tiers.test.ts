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
const sol = model('openai', 'gpt-sol', 'sol', '2026-11-17', 30);
const astra = model('openai', 'gpt-astra', 'astra', '2026-11-17', 60);
const deadPro = model('openai', 'gpt-pro', 'pro-old', '2026-03-05', 180);
// Newer siblings no account offers, as a catalogue running ahead of an account's list has.
const solSibling = model('openai', 'gpt-sol', 'sol-sibling', '2026-11-24', 30);
const astraSibling = model('openai', 'gpt-astra', 'astra-sibling', '2026-11-24', 60);

const tiersOf = (offered: readonly CatalogueModel[], catalogue = offered) =>
  deriveTiers(catalogue, new Set(offered.map((m) => m.id)));

describe('deriveTiers on a maker whose lines are named', () => {
  const offered = [luna, terra, sol, astra, deadPro];

  it('ranks a named family by its line, whatever a dead pricier model costs', () => {
    const tiers = tiersOf(offered);
    expect(tiers.get('luna')).toEqual({ tier: ModelTier.Efficient, status: ModelStatus.Current });
    expect(tiers.get('terra')).toEqual({ tier: ModelTier.Balanced, status: ModelStatus.Current });
    expect(tiers.get('sol')).toEqual({ tier: ModelTier.Capable, status: ModelStatus.Current });
    expect(tiers.get('astra')).toEqual({ tier: ModelTier.Frontier, status: ModelStatus.Current });
    expect(tiers.get('pro-old')).toEqual({ tier: null, status: ModelStatus.Superseded });
  });

  it('keeps an offered named model current when only an unoffered sibling is newer', () => {
    const tiers = tiersOf(offered, [...offered, solSibling, astraSibling]);
    expect(tiers.get('sol')).toEqual({ tier: ModelTier.Capable, status: ModelStatus.Current });
    expect(tiers.get('astra')).toEqual({ tier: ModelTier.Frontier, status: ModelStatus.Current });
  });

  it('supersedes an unnamed family released before the newest named model and price-ranks a newer one', () => {
    const fresh = model('openai', 'gpt-nova', 'nova', '2026-12-01', 30);
    const tiers = tiersOf([...offered, fresh]);
    expect(tiers.get('nova')).toEqual({ tier: ModelTier.Capable, status: ModelStatus.Current });
    expect(tiers.get('pro-old')?.status).toBe(ModelStatus.Superseded);
  });
});
