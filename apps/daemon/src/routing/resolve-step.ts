import {
  isModelTier,
  isPickableModel,
  type AccountModelDto,
  type Effort,
  type ModelProfileDto,
  type ModelSetting,
  type ModelTier,
  type WorkstreamStep,
} from '@10db/contracts';
import type { AccountRow } from '@10db/db';
import { chooseModel, type ChooseInput } from './choose-model';

/**
 * What choosing again needs besides what the account offers: the step's task and project, and the effort and
 * fallback rung the playbook gives the step now.
 */
export interface StepContext extends Pick<
  ChooseInput,
  'task' | 'project' | 'tierOverrides' | 'effort' | 'fallback'
> {
  /**
   * The tier the planned model is in, for a step whose model the account refused: the step starts over in
   * that tier whatever its setting, and keeps the setting.
   */
  readonly plannedTier?: ModelTier | undefined;
}

/** Whether the account can run `model` now, at `effort` when one is given. */
function modelOffered(
  model: string,
  effort: Effort | null,
  profiles: readonly ModelProfileDto[],
  accountModels: readonly AccountModelDto[],
): boolean {
  if (isModelTier(model)) return false;
  const named = profiles.filter((p) => p.model === model);
  if (named.length > 0)
    return named.some((p) => (effort === null || p.effort === effort) && isPickableModel(p.status));
  // A model the account lists that the catalogue has no profile for still launches.
  return accountModels.some((m) => m.model === model && !m.unusable);
}

/** Whether the account can run the step's model at the step's effort now. */
function offered(
  step: WorkstreamStep,
  profiles: readonly ModelProfileDto[],
  accountModels: readonly AccountModelDto[],
): boolean {
  return modelOffered(step.model, step.effort, profiles, accountModels);
}

/**
 * Whether an account can run what a task's model setting names: a model is checked against what the account
 * offers, at any effort. A tier or Automatic setting always resolves to something on offer, so it can run.
 */
export function accountCanRun(
  setting: ModelSetting,
  profiles: readonly ModelProfileDto[],
  accountModels: readonly AccountModelDto[],
): boolean {
  return setting.kind !== 'model' || modelOffered(setting.model, null, profiles, accountModels);
}

/** Why a step cannot run as planned, for the reason it carries afterwards. */
function whyNot(
  step: WorkstreamStep,
  account: Pick<AccountRow, 'label'>,
  profiles: readonly ModelProfileDto[],
  accountModels: readonly AccountModelDto[],
): string {
  if (isModelTier(step.model))
    return step.chosenByBuilder
      ? `the model chosen for this task is not offered by ${account.label}`
      : 'no model was chosen when this step was planned';
  if (accountModels.some((m) => m.model === step.model && m.unusable))
    return `${step.model} is marked unusable on ${account.label}`;
  if (profiles.some((p) => p.model === step.model))
    return `${step.model} at ${step.effort} effort is not offered by ${account.label}`;
  return `${step.model} is not offered by ${account.label}`;
}

/**
 * The step as it will start on `account`. A planned model the account offers, and has not marked unusable,
 * is kept. Otherwise (the project moved accounts, the account's list changed, the model was refused, or the
 * step was planned with nothing to run) the step's setting is applied again to what the account offers now,
 * and the reason says why. When nothing is on offer the result names the tier and has no profile: there is
 * nothing to launch, and the caller holds the account.
 */
export function resolveStep(
  step: WorkstreamStep,
  account: Pick<AccountRow, 'label'>,
  profiles: readonly ModelProfileDto[],
  accountModels: readonly AccountModelDto[],
  context: StepContext,
): WorkstreamStep {
  if (offered(step, profiles, accountModels)) return step;
  const refused = accountModels.some((m) => m.model === step.model && m.unusable);
  const startOverTier = refused ? context.plannedTier : undefined;
  // The setting the step was planned with stands for what the playbook asked: it is applied again. A default
  // pick runs its tier again at the effort the step had reached, an escalation's included.
  const ladderTier = step.ladder && step.setting?.kind === 'tier' ? step.setting.tier : null;
  const choice = chooseModel({
    ...context,
    ...(ladderTier === null
      ? {}
      : { fallback: { tier: ladderTier, top: false, effort: step.effort } }),
    def: { role: step.role, need: step.need },
    requirements: ladderTier === null ? [step.setting ?? { kind: 'automatic' }] : [],
    defaultTier: ladderTier,
    pinned: step.pinned,
    accountModels,
    profiles,
    ...(startOverTier === undefined ? {} : { startOverTier }),
  });
  const profileId = choice.profile?.id ?? null;
  if (choice.model === step.model && choice.effort === step.effort && profileId === step.profileId)
    return step;
  return {
    ...step,
    profileId,
    model: choice.model,
    effort: choice.effort,
    // A refusal moves the step to another model of its tier, not to another kind of choice.
    setting: startOverTier === undefined ? choice.setting : step.setting,
    overBudget: choice.overBudget,
    pinned: choice.pinned,
    chosenByBuilder: choice.fromTask,
    reason: `${whyNot(step, account, profiles, accountModels)}, so the step was resolved again: ${choice.reason}`,
  };
}
