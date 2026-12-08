import type { AccountId, KindDto, ProjectId, Provider } from '@10db/contracts';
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
