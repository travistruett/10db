import type { AccountModelDto, ModelProfileDto, StepRole, WorkstreamStep } from '@10db/contracts';
import { costOnAccount } from './cost-on-account';
import { climbLadder } from './ladder';
import { automatic } from './pools';
import { ROLE_DEFAULT, strongerDefault } from './role-defaults';

export interface RouteInput {
  readonly role: StepRole;
  readonly need: number;
  readonly budgetCeiling: number | null;
  /** The profiles to choose among: the caller has already narrowed them to the account and the setting. */
  readonly profiles: readonly ModelProfileDto[];
  /**
   * The account's own list. Where it prices a model, the ceiling is compared with the cost per task scaled to
   * that price (`costOnAccount`); without it, or for a model it prices at nothing, with the maker's figure.
   */
  readonly accountModels?: readonly AccountModelDto[];
}

export interface RouteChoice {
  readonly profile: ModelProfileDto;
  readonly reason: string;
  readonly overBudget: boolean;
}

/** No profile has a cost and an Intelligence score to compare on yet: there is nothing to route on. */
export class UnmeasuredError extends Error {
  override name = 'UnmeasuredError';
}

/** Every role routes on AA's Intelligence Index, a quarter of which is coding. */
const score = (p: ModelProfileDto): number | null => p.scores.intelligence;

function measured(profiles: readonly ModelProfileDto[]): ModelProfileDto[] {
  return profiles.filter((p) => score(p) !== null && p.costPerTaskUsd !== null);
}

const preference =
  (accountModels?: readonly AccountModelDto[]) => (a: ModelProfileDto, b: ModelProfileDto) =>
    (costOnAccount(a, accountModels) ?? 0) - (costOnAccount(b, accountModels) ?? 0) ||
    (b.outputTokensPerSecond ?? 0) - (a.outputTokensPerSecond ?? 0) ||
    (score(a) ?? 0) - (score(b) ?? 0);

const withinCeiling = (
  p: ModelProfileDto,
  ceiling: number | null,
  accountModels?: readonly AccountModelDto[],
) => ceiling === null || (costOnAccount(p, accountModels) ?? 0) <= ceiling;
const dollars = (n: number) => `$${String(n)}`;

/** The cost a reason names beside the ceiling, when the account's price made it differ from the maker's figure. */
const costNote = (p: ModelProfileDto, accountModels?: readonly AccountModelDto[]): string => {
  const cost = costOnAccount(p, accountModels);
  return cost === null || cost === p.costPerTaskUsd
    ? ''
    : ` (${dollars(Number(cost.toPrecision(6)))} a task on this account)`;
};

/** The cheapest measured profile at or above the step's need and floor, within the ceiling. */
export function route(input: RouteInput): RouteChoice {
  const [first, ...others] = measured(input.profiles);
  if (first === undefined) throw new UnmeasuredError('No profile has an intelligence score yet');
  const candidates = [first, ...others];
  const minimum = input.need;
  const priced = input.accountModels;
  const able = candidates.filter((p) => (score(p) ?? 0) >= minimum).sort(preference(priced));
  const best = able.find((p) => withinCeiling(p, input.budgetCeiling, priced)) ?? able[0];
  if (!best) {
    const strongerFirst = (a: ModelProfileDto, b: ModelProfileDto): number =>
      (score(b) ?? 0) - (score(a) ?? 0) || preference(priced)(a, b);
    const strongest = candidates.reduce((top, p) => (strongerFirst(p, top) < 0 ? p : top), first);
    return {
      profile: strongest,
      overBudget: !withinCeiling(strongest, input.budgetCeiling, priced),
      reason: `by score: none reaches ${String(minimum)} intelligence, so the highest scoring`,
    };
  }
  const overBudget = !withinCeiling(best, input.budgetCeiling, priced);
  const budget =
    overBudget && input.budgetCeiling !== null
      ? `; over the budget ceiling of ${dollars(input.budgetCeiling)}${costNote(best, priced)}`
      : '';
  return {
    profile: best,
    overBudget,
    reason: `by score: cheapest profile at or above ${String(minimum)} intelligence${budget}`,
  };
}

export interface EscalateInput {
  readonly budgetCeiling: number | null;
  readonly profiles: readonly ModelProfileDto[];
  /** Why the step is being retried, as a phrase: "the gate failed". */
  readonly why: string;
  /** The account's own list, as on `RouteInput`. */
  readonly accountModels?: readonly AccountModelDto[];
}

/** One rung up the role defaults' ladder, for a profile with nothing to compare on; the ceiling has no cost to apply. */
function climbRoleDefaults(
  step: WorkstreamStep,
  here: ModelProfileDto,
  input: EscalateInput,
): { readonly step: WorkstreamStep; readonly escalated: boolean } {
  const current = `${step.model}@${step.effort}`;
  const next = strongerDefault(here, input.profiles, ROLE_DEFAULT[step.role].tier);
  if (!next)
    return {
      step: { ...step, reason: `kept ${current} after ${input.why}: no stronger model offered` },
      escalated: false,
    };
  return {
    escalated: true,
    step: {
      ...step,
      profileId: next.id,
      model: next.model,
      effort: next.effort,
      overBudget: false,
      reason: `escalated from ${current} after ${input.why}: the next stronger model, by role default`,
    },
  };
}

/**
 * One rung up the default ladder, for a step that runs the playbook's default pick: never by score, and the
 * ceiling, which defaults never consult, does not hold it.
 */
function climbDefaultLadder(
  step: WorkstreamStep,
  here: ModelProfileDto | undefined,
  input: EscalateInput,
): { readonly step: WorkstreamStep; readonly escalated: boolean } {
  const current = `${step.model}@${step.effort}`;
  const from = here ?? {
    tier: step.setting?.kind === 'tier' ? step.setting.tier : null,
    effort: step.effort,
  };
  const next = climbLadder(from, input.profiles);
  if (!next)
    return {
      step: {
        ...step,
        reason: `kept ${current} after ${input.why}: the top of the default ladder`,
      },
      escalated: false,
    };
  return {
    escalated: true,
    step: {
      ...step,
      profileId: next.profile.id,
      model: next.profile.model,
      effort: next.profile.effort,
      setting: { kind: 'tier', tier: next.rung.tier },
      overBudget: false,
      reason: `escalated from ${current} after ${input.why}: the next rung of the default ladder, ${next.reason}`,
    },
  };
}

/**
 * One profile up in intelligence (spec §5.2.5); a pinned step, a model the task names, the top, or the ceiling keeps it. A step
 * that runs the playbook's default pick climbs the default ladder, and one whose profile has no score or cost
 * to compare on climbs the role defaults.
 */
export function escalateStep(
  step: WorkstreamStep,
  input: EscalateInput,
): { readonly step: WorkstreamStep; readonly escalated: boolean } {
  const current = `${step.model}@${step.effort}`;
  if (step.pinned)
    return {
      step: { ...step, reason: `kept ${current} after ${input.why}: pinned` },
      escalated: false,
    };
  // A model the builder named for the task is never left for another; a tier they named still climbs.
  if (step.chosenByBuilder && step.setting?.kind === 'model')
    return {
      step: { ...step, reason: `kept ${current} after ${input.why}: chosen for this task` },
      escalated: false,
    };
  const here = input.profiles.find((p) => p.id === step.profileId);
  if (step.ladder) return climbDefaultLadder(step, here, input);
  if (here && (score(here) === null || here.costPerTaskUsd === null))
    return climbRoleDefaults(step, here, input);
  const hereScore = here ? score(here) : null;
  const level = hereScore ?? step.need;
  const stronger = measured(input.profiles.filter(automatic)).filter(
    (p) => (score(p) ?? 0) > level,
  );
  const next = stronger
    .filter((p) => withinCeiling(p, input.budgetCeiling, input.accountModels))
    .sort(preference(input.accountModels))[0];
  if (!next) {
    const limit =
      input.budgetCeiling === null || stronger.length === 0
        ? 'no stronger profile'
        : `no stronger profile within the budget ceiling of ${dollars(input.budgetCeiling)}`;
    return {
      step: { ...step, reason: `kept ${current} after ${input.why}: ${limit}` },
      escalated: false,
    };
  }
  return {
    escalated: true,
    step: {
      ...step,
      profileId: next.id,
      model: next.model,
      effort: next.effort,
      overBudget: false,
      reason: `escalated from ${current} after ${input.why}`,
    },
  };
}
