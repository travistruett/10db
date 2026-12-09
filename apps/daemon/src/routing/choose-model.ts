import {
  Effort,
  isModelTier,
  isPickableModel,
  type AccountModelDto,
  type ModelProfileDto,
  type ModelSetting,
  ModelTier,
  type ProjectDto,
  type StepRole,
  type TaskDto,
} from '@10db/contracts';
import { pickAtTier } from './ladder';
import type { FallbackRung } from './playbook-defaults';
import {
  atEffort,
  automatic,
  effortLevel,
  priceOf,
  tierLevel,
  tierPool,
  topModel,
  topSpan,
  withTopSpan,
  type TierPool,
} from './pools';
import { pickByDefault, ROLE_DEFAULT } from './role-defaults';
import { route, UnmeasuredError, type RouteChoice } from './router';

/** What a task tells the choice: its own model setting and effort. */
export type ChooseTask = Pick<TaskDto, 'modelSetting' | 'effortPin'>;

export interface ChooseInput {
  readonly def: { readonly role: StepRole; readonly need: number };
  /**
   * What the step asks of the model: the playbook cell's setting and each kind override's. The strongest
   * result wins, and an `automatic` one routes at the step's need.
   */
  readonly requirements: readonly ModelSetting[];
  /**
   * The tier of the playbook's default pick for the step, when no scope sets the cell's model: its top model
   * runs at the step's effort, by tier and never by score, and competes with the requirements. A task's own
   * setting or a refused model's tier replaces it as it replaces them.
   */
  readonly defaultTier?: ModelTier | null;
  /** The effort the playbook fixes for the step; null leaves it to the router. */
  readonly effort: Effort | null;
  /**
   * The rung to run on when no profile has a score, with the effort it runs at: the cell's, or the rung's own
   * raised by the kinds'. Null runs the role's default tier at the effort above, when one is fixed.
   */
  readonly fallback: FallbackRung | null;
  /** The playbook cell names one model: the result is pinned when that model is what runs. */
  readonly pinned: boolean;
  readonly task: ChooseTask;
  readonly project: Pick<ProjectDto, 'budgetCeiling'>;
  /** What the project's account offers, already narrowed by `offeredProfiles`. */
  readonly profiles: readonly ModelProfileDto[];
  /** The model the account runs for a tier instead of the automatic choice. */
  readonly tierOverrides: Readonly<Partial<Record<ModelTier, string>>>;
  /**
   * The account's own list, when the caller has it. With a list, an override naming a model the list lacks, or
   * has marked unusable, is not offered and gives way to the tier's automatic choice; without one an override
   * is launched as named, since nothing else can say what the account serves.
   */
  readonly accountModels?: readonly AccountModelDto[];
  /**
   * For a step whose model the account refused: the tier of that model. The step starts over in it whatever it
   * asks for, and the reason says so.
   */
  readonly startOverTier?: ModelTier;
  /**
   * Whether profiles that carry scores are routed by them. Off, the rung decides, which never refuses: a Plan
   * conversation chooses its model this way. Default on.
   */
  readonly byScore?: boolean;
}

export interface ModelChoice {
  /** Null when the account offers nothing routing may pick for the tier, or its override names a model with no profile. */
  readonly profile: ModelProfileDto | null;
  /** What to launch: the profile's model, an override's, or the tier's name when nothing is on offer. */
  readonly model: string;
  readonly effort: Effort;
  /** The tier the choice was made in, which names the step's model when there is no profile. */
  readonly tier: ModelTier;
  /** The setting that decided: the winning requirement. */
  readonly setting: ModelSetting;
  readonly reason: string;
  readonly overBudget: boolean;
  readonly pinned: boolean;
  /** The playbook's default pick decided, so a retry climbs the default ladder. */
  readonly ladder: boolean;
  /** The builder set a model on the task, so the choice is theirs and not the router's. */
  readonly fromTask: boolean;
}

/** What a reason calls the task's own model setting. */
const TASK_SETTING = "the task's own setting";

/** A choice before the task's own setting is known to have decided it. */
type Picked = Omit<ModelChoice, 'fromTask'>;

interface Made {
  readonly profile: ModelProfileDto;
  readonly reason: string;
  readonly overBudget: boolean;
}

const describeSetting = (setting: ModelSetting): string => {
  switch (setting.kind) {
    case 'automatic':
      return 'Automatic';
    case 'tier':
      return `the ${setting.tier} tier`;
    case 'top_of_tier':
      return setting.tier === undefined ? 'top of tier' : `top of the ${setting.tier} tier`;
    case 'model':
      return setting.model;
  }
};

/** Whether `a` is stronger than `b`: higher Intelligence when both are scored, else the higher rung, the dearer, then the higher effort. */
function stronger(a: Picked, b: Picked): boolean {
  if (a.profile === null || b.profile === null) {
    // A choice with no profile is a tier's override launched as named: the higher tier still wins.
    const tiers = tierLevel(a.tier) - tierLevel(b.tier);
    return tiers === 0 ? a.profile !== null && b.profile === null : tiers > 0;
  }
  const [x, y] = [a.profile, b.profile];
  const [sx, sy] = [x.scores.intelligence, y.scores.intelligence];
  if (sx !== null && sy !== null && sx !== sy) return sx > sy;
  const rung = (p: ModelProfileDto) => (p.tier === null ? -1 : tierLevel(p.tier));
  return (
    (rung(x) - rung(y) ||
      priceOf(x) - priceOf(y) ||
      effortLevel(x.effort) - effortLevel(y.effort)) > 0
  );
}

/**
 * Chooses the model and effort for one step, in one place. The task's own setting, when it has one, is the
 * step's only requirement; otherwise every requirement the playbook gives is chosen for on its own and the
 * strongest result wins. A requirement that names a model the account does not offer, or one its maker has
 * retired, takes the automatic choice of the step's rung, and the reason says so.
 */
export function chooseModel(input: ChooseInput): ModelChoice {
  const { def } = input;
  const byScore = input.byScore ?? true;
  const rung: FallbackRung = input.fallback ?? {
    tier: ROLE_DEFAULT[def.role].tier,
    top: false,
    effort: input.effort ?? ROLE_DEFAULT[def.role].effort,
  };
  const fixed = input.task.effortPin ?? input.effort;
  // The rung carries its own effort, already raised by the kinds of the task; only the task's pin overrides it.
  const effort = input.task.effortPin ?? rung.effort;
  const own = input.task.modelSetting;
  // A model the builder named is never replaced by a sibling: a refusal of it leaves the step with nothing to run.
  const namedByTask = own?.kind === 'model';
  const asked: { readonly settings: readonly ModelSetting[]; readonly source: string | null } =
    input.startOverTier !== undefined && !namedByTask
      ? {
          settings: [{ kind: 'tier', tier: input.startOverTier }],
          source: `the refused model's tier (${input.startOverTier})`,
        }
      : input.task.modelSetting
        ? { settings: [input.task.modelSetting], source: TASK_SETTING }
        : {
            settings:
              input.requirements.length > 0 || (input.defaultTier ?? null) !== null
                ? input.requirements
                : [{ kind: 'automatic' }],
            source: null,
          };

  /**
   * Each model of the profiles at the fixed effort, or the nearest one it offers. With no effort fixed, the
   * profiles up to high: only a fixed effort or an escalation reaches xhigh or max, and a pool with nothing
   * lower keeps them so the step is never refused.
   */
  const atFixed = (profiles: readonly ModelProfileDto[]): readonly ModelProfileDto[] => {
    if (fixed === null) {
      const ordinary = profiles.filter((p) => effortLevel(p.effort) <= effortLevel(Effort.High));
      return ordinary.length > 0 ? ordinary : profiles;
    }
    const models = [...new Set(profiles.map((p) => p.model))];
    return models.flatMap((m) => atEffort(m, fixed, profiles) ?? []);
  };

  const scored = (considered: readonly ModelProfileDto[]): Made => {
    const choice: RouteChoice = route({
      role: def.role,
      need: def.need,
      budgetCeiling: input.project.budgetCeiling,
      profiles: considered,
      ...(input.accountModels === undefined ? {} : { accountModels: input.accountModels }),
    });
    return { profile: choice.profile, reason: choice.reason, overBudget: choice.overBudget };
  };

  const byRung = (
    pool: TierPool,
    considered: readonly ModelProfileDto[],
    top: boolean,
    note: string,
  ) => {
    const picked = pickByDefault({ tier: pool.tier, profiles: considered }, effort, top, '');
    return (
      picked && { profile: picked.profile, reason: `${picked.reason}${note}`, overBudget: false }
    );
  };

  /** The profile of a pool for the step: by score when asked to and the pool carries one, else by the rung. */
  const pickIn = (pool: TierPool, top: boolean): Made | undefined => {
    const profiles = top ? topModel(pool.profiles) : pool.profiles;
    if (!byScore) return byRung(pool, profiles, top, '');
    try {
      return scored(atFixed(profiles));
    } catch (error) {
      if (!(error instanceof UnmeasuredError)) throw error;
      return byRung(
        pool,
        profiles,
        top,
        '; no profile has an intelligence score to compare on yet (sync Artificial Analysis to route by score)',
      );
    }
  };

  /** The choice for one setting; `asDefault` marks a tier setting that is the playbook's default pick. */
  const choose = (setting: ModelSetting, asDefault = false): Picked => {
    const source = asked.source === null ? '' : `${asked.source}: `;
    const finish = (made: Made | undefined, tier: ModelTier, note: string): Picked => {
      if (!made)
        return {
          profile: null,
          model: tier,
          effort,
          tier,
          setting,
          reason: `${source}${note}no model offered for the ${tier} tier`,
          overBudget: false,
          pinned: false,
          ladder: false,
        };
      return {
        profile: made.profile,
        model: made.profile.model,
        effort: made.profile.effort,
        tier: made.profile.tier ?? tier,
        setting,
        reason: `${source}${note}${made.reason}`,
        overBudget: made.overBudget,
        pinned: false,
        ladder: false,
      };
    };

    /**
     * The account's override for the tier, as a choice, when it has one that applies. An override naming a model
     * with no profile at all (an account that lists none) is launched as named; one whose model is retired is not.
     */
    const overrideFor = (tier: ModelTier, note: string): Picked | undefined => {
      // Capable and Frontier were one tier with one override, so an unset Frontier override is the Capable one.
      const name =
        input.tierOverrides[tier] ??
        (tier === ModelTier.Frontier ? input.tierOverrides[ModelTier.Capable] : undefined);
      if (name === undefined) return undefined;
      const listed = input.accountModels ?? [];
      if (listed.length > 0 && !listed.some((m) => m.model === name && !m.unusable))
        return undefined;
      const described = input.profiles.filter((p) => p.model === name);
      const named = described.filter((p) => isPickableModel(p.status));
      const prefix = `${note}the account's ${tier} model: `;
      if (named.length > 0) return finish(pickIn({ tier, profiles: named }, false), tier, prefix);
      if (described.length > 0) return undefined;
      return {
        profile: null,
        model: name,
        effort,
        tier,
        setting,
        reason: `${source}${note}the account's ${tier} model ${name}`,
        overBudget: false,
        pinned: false,
        ladder: false,
      };
    };

    /** The tier's automatic choice, or the account's override for the tier. */
    const inTier = (tier: ModelTier, top: boolean, note: string, spanning = true): Picked => {
      // A top pick takes the dearest model of every tier its tier spans, unless the tier was named.
      const found = tierPool(tier, input.profiles);
      const pool = found && top && spanning ? withTopSpan(found, input.profiles) : found;
      // Capable and Frontier were one tier, so a step between them has not moved.
      const together = topSpan(ModelTier.Capable);
      const moved =
        pool === undefined ||
        pool.tier === tier ||
        (together.includes(tier) && together.includes(pool.tier))
          ? ''
          : `no ${tier} model is offered, so the ${pool.tier} tier: `;
      const overridden = top ? undefined : overrideFor(pool?.tier ?? tier, `${note}${moved}`);
      if (overridden) return overridden;
      if (!pool) return finish(undefined, tier, note);
      return finish(pickIn(pool, top), pool.tier, `${note}${moved}`);
    };

    /** Scores route among everything on offer; with none, the rung decides. */
    const automaticChoice = (): Picked => {
      const every = input.profiles.filter(automatic);
      if (byScore && every.length > 0) {
        try {
          const made = scored(atFixed(every));
          return overrideFor(made.profile.tier ?? rung.tier, '') ?? finish(made, rung.tier, '');
        } catch (error) {
          if (!(error instanceof UnmeasuredError)) throw error;
        }
      }
      const found = inTier(rung.tier, rung.top, '');
      // A rung that takes the top still reads the account's override of the tier the pick landed in.
      return rung.top && found.profile ? (overrideFor(found.tier, '') ?? found) : found;
    };

    /**
     * The playbook's default pick: the account's override for the tier it lands in, else that tier's top model at
     * the step's effort, the next tier down where the account lacks it. Never by score.
     */
    const onLadder = (tier: ModelTier): Picked => {
      const note = "the playbook's default: ";
      const picked = pickAtTier({ tier, effort }, input.profiles);
      const landed = picked?.tier ?? tier;
      const moved = landed === tier ? '' : `no ${tier} model is offered, so the ${landed} tier: `;
      const choice =
        overrideFor(landed, `${note}${moved}`) ??
        finish(
          picked && { profile: picked.profile, reason: picked.reason, overBudget: false },
          landed,
          note,
        );
      return { ...choice, ladder: true };
    };

    switch (setting.kind) {
      case 'automatic':
        return automaticChoice();
      case 'top_of_tier':
        // Named, the top of exactly that tier. Without a tier, the tier the step would have landed in, taken
        // to the dearest model of every tier it spans.
        return setting.tier === undefined
          ? inTier(automaticChoice().tier, true, '')
          : inTier(setting.tier, true, '', false);
      case 'tier':
        return asDefault ? onLadder(setting.tier) : inTier(setting.tier, false, '');
      case 'model': {
        const model = setting.model;
        const described = input.profiles.filter((p) => p.model === model);
        const named = described.filter((p) => isPickableModel(p.status));
        if (named.length === 0 && asked.source === TASK_SETTING) {
          // A model the account lists that no profile describes still launches, as named: `accountCanRun`
          // says the same, so a start and a fallback move agree with what is chosen here.
          const listed =
            described.length === 0 &&
            !isModelTier(model) &&
            (input.accountModels ?? []).some((m) => m.model === model && !m.unusable);
          return {
            profile: null,
            // A tier name is never launched: the step has nothing to run on and is refused, not moved.
            model: listed ? model : rung.tier,
            effort,
            tier: rung.tier,
            setting,
            reason: listed
              ? `${source}${model}, which this account lists`
              : `${model} was chosen for this task and is not offered by this account, so no other model was substituted`,
            overBudget: false,
            pinned: false,
            ladder: false,
          };
        }
        if (named.length === 0)
          return inTier(
            rung.tier,
            false,
            `${describeSetting(setting)} is not offered by this account, so the ${rung.tier} tier's choice: `,
          );
        const tier = named[0]?.tier ?? rung.tier;
        return finish(pickIn({ tier, profiles: named }, false), tier, '');
      }
    }
  };

  // The default pick comes first, so a requirement must be stronger to win over it.
  const defaultTier = asked.source === null ? (input.defaultTier ?? null) : null;
  const [first, ...rest] = asked.settings;
  let best =
    defaultTier === null
      ? choose(first ?? { kind: 'automatic' })
      : choose({ kind: 'tier', tier: defaultTier }, true);
  for (const setting of defaultTier === null ? rest : asked.settings) {
    const next = choose(setting);
    if (stronger(next, best)) best = next;
  }
  return {
    ...best,
    // A task's `automatic` setting leaves the choice to the router, so it is not the builder's.
    fromTask: own !== null && own.kind !== 'automatic',
    // Only the cell's own pin is held; a task's setting or a refused model's tier is not the cell's.
    pinned:
      input.pinned &&
      asked.source === null &&
      best.setting.kind === 'model' &&
      best.profile?.model === best.setting.model,
  };
}
