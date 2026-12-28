import {
  isModelTier,
  StepRole,
  type AccountId,
  type Effort,
  type KindDto,
  type ModelTier,
  type ProjectId,
  type Provider,
} from '@10db/contracts';
import {
  getAccount,
  getAppSetting,
  getPlaybook,
  listAccountModels,
  listKinds,
  listModelProfiles,
  type DbReader,
} from '@10db/db';
import {
  chooseModel,
  offeredProfiles,
  SIZED_ROUNDS_SETTING_KEY,
  SizedRounds,
  type ChooseInput,
  type PlaybookScopes,
} from '../routing';

/**
 * What choosing a model reads for an account running a harness: the profiles it offers, and the account's own
 * tier overrides with its list, which decides whether an override is offered. A reader of the database
 * gathers them, so the rules themselves stay pure.
 */
export function routingInputs(
  db: DbReader,
  input: { readonly accountId: AccountId; readonly harness: Provider },
): Pick<ChooseInput, 'profiles' | 'tierOverrides' | 'accountModels'> {
  const account = getAccount(db, input.accountId);
  // The harness decides which models a step can run on.
  const provider = input.harness;
  const accountModels = listAccountModels(db, account.id);
  return {
    // The provider's profiles, and with a model list only those it names; `offeredProfiles` still applies the
    // list's unusable marks and efforts.
    profiles: offeredProfiles(
      listModelProfiles(db, {
        provider,
        ...(accountModels.length > 0 ? { models: accountModels.map((m) => m.model) } : {}),
      }),
      accountModels,
      provider,
    ),
    tierOverrides:
      'tierOverrides' in account.settings ? (account.settings.tierOverrides ?? {}) : {},
    accountModels,
  };
}

/**
 * The model a tier resolves to on an account running a harness, by the tier's default and never by score, so no
 * score refuses it; null when the account offers none. `effort` null leaves the effort to the router.
 */
export function tierDefaultChoice(
  db: DbReader,
  on: { readonly accountId: AccountId; readonly harness: Provider },
  tier: ModelTier,
  effort: Effort | null,
  project: ChooseInput['project'],
): ReturnType<typeof chooseModel> | null {
  const choice = chooseModel({
    ...routingInputs(db, on),
    def: { role: StepRole.Plan, need: 0 },
    requirements: [{ kind: 'automatic' }],
    effort,
    fallback: null,
    pinned: false,
    task: { modelSetting: { kind: 'tier', tier }, effortPin: effort },
    project,
    byScore: false,
  });
  return isModelTier(choice.model) ? null : choice;
}

/**
 * The kinds and the playbook overrides a project's tasks resolve against: its own, then the global ones.
 * With no project, only the global ones. The sized review rounds are the same for every project.
 */
export function playbookInputs(
  db: DbReader,
  projectId: ProjectId | null,
): { readonly kinds: KindDto[]; readonly playbook: PlaybookScopes } {
  const sized = SizedRounds.safeParse(getAppSetting(db, SIZED_ROUNDS_SETTING_KEY));
  return {
    kinds: listKinds(db),
    playbook: {
      project: projectId === null ? null : getPlaybook(db, projectId),
      global: getPlaybook(db, null),
      ...(sized.success ? { sized: sized.data } : {}),
    },
  };
}
