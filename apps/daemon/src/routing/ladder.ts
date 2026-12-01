import type { ModelProfileDto, ModelTier } from '@10db/contracts';
import { DEFAULT_LADDER, type TierAtEffort } from './playbook-defaults';
import { atEffort, effortLevel, tierLevel, tierOrBelow, topModel } from './pools';

export interface TierPick {
  readonly profile: ModelProfileDto;
  /** The tier the profile was taken from: the one asked for, or the next one down the account offers. */
  readonly tier: ModelTier;
  readonly reason: string;
}

/**
 * The top model of the tier at the effort, or at the nearest effort it offers; where the account lacks the
 * tier, the top model of the next tier down. Never by score. Undefined when the account offers nothing.
 */
export function pickAtTier(
  asked: TierAtEffort,
  profiles: readonly ModelProfileDto[],
): TierPick | undefined {
  const pool = tierOrBelow(asked.tier, profiles);
  if (pool === undefined) return undefined;
  const model = topModel(pool.profiles)[0]?.model;
  const profile = model === undefined ? undefined : atEffort(model, asked.effort, pool.profiles);
  if (profile === undefined) return undefined;
  const moved = pool.tier === asked.tier ? '' : `no ${asked.tier} model is offered, so `;
  return {
    profile,
    tier: pool.tier,
    reason: `${moved}the top model of the ${pool.tier} tier at ${asked.effort} effort`,
  };
}

/** How strong a profile is on the ladder: its tier, then its effort. */
const strength = (p: Pick<ModelProfileDto, 'tier' | 'effort'>): readonly [number, number] => [
  p.tier === null ? -1 : tierLevel(p.tier),
  effortLevel(p.effort),
];

const strongerThan = (
  a: Pick<ModelProfileDto, 'tier' | 'effort'>,
  b: Pick<ModelProfileDto, 'tier' | 'effort'>,
): boolean => {
  const [x, y] = [strength(a), strength(b)];
  return x[0] > y[0] || (x[0] === y[0] && x[1] > y[1]);
};

/**
 * The first rung of the default ladder that runs, on this account, a model stronger than `from`: a higher
 * tier, or the same tier at a higher effort. Undefined at the top.
 */
export function climbLadder(
  from: Pick<ModelProfileDto, 'tier' | 'effort'>,
  profiles: readonly ModelProfileDto[],
): (TierPick & { readonly rung: TierAtEffort }) | undefined {
  for (const rung of DEFAULT_LADDER) {
    const picked = pickAtTier(rung, profiles);
    if (picked !== undefined && strongerThan(picked.profile, from)) return { ...picked, rung };
  }
  return undefined;
}
