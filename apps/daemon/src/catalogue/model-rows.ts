import {
  AccountKind,
  harnessesOf,
  Effort,
  ModelStatus,
  type AccountDto,
  type AccountId,
  type AccountModelDto,
  type ModelEffortDto,
  type ModelProfileDto,
  type ModelRowDto,
  type Provider,
  type SupportedAccountKind,
} from '@10db/contracts';
import type { OpenRouterMeasure } from '@10db/db';
import { costOnAccount, offeredProfiles } from '../routing';
import { joinModel, RUNTIME_MAKER, runnability } from './join';
import { effortFacts, modelSpeed, speedProviderFor } from './model-facts';
import type { Catalogue, CatalogueModel } from './source';

/** What the list needs to know of an account: which it is, and whether it still counts. */
export type ModelRowAccount = Pick<AccountDto, 'id' | 'kind' | 'settings' | 'archived'>;

export interface ModelRowsInput {
  readonly profiles: readonly ModelProfileDto[];
  readonly offers: readonly AccountModelDto[];
  readonly accounts: readonly ModelRowAccount[];
  /** The catalogue in use; null when this daemon has none. */
  readonly catalogue: Catalogue | null;
  /**
   * The account the costs are for. A model it offers lists only the efforts it offers, priced on it; any other
   * model keeps every effort at the maker's cost. Without one, costs are the maker's.
   */
  readonly account?: ModelRowAccount;
  /**
   * What OpenRouter measures, by catalogue model id: its relayed Artificial Analysis scores, which show on a
   * model's Max effort when AA has none, and each provider's speed. Without it every figure is AA's.
   */
  readonly openRouter?: ReadonlyMap<string, readonly OpenRouterMeasure[]>;
  /** The time a speed row's age is judged against. */
  readonly now: Date;
}

const EFFORT_ORDER: readonly Effort[] = Object.values(Effort);
const effortLevel = (effort: Effort): number => EFFORT_ORDER.indexOf(effort);

/**
 * A model's efforts, strongest Intelligence first. Equal scores go to the cheaper effort, then the higher one;
 * unscored efforts come last, highest effort first.
 */
function listEfforts(
  profiles: readonly ModelProfileDto[],
  accountModels: readonly AccountModelDto[] | undefined,
  measured: {
    readonly openRouter: readonly OpenRouterMeasure[];
    readonly provider: string | null;
    readonly now: Date;
  },
): ModelEffortDto[] {
  const withFacts = profiles.map((p) => {
    const cost = costOnAccount(p, accountModels);
    return {
      p,
      cost,
      facts: effortFacts({
        aa: p,
        isMax: p.effort === Effort.Max,
        costPerTaskUsd: cost,
        ...measured,
      }),
    };
  });
  // Ranked on Artificial Analysis's own score, so numbers arriving from OpenRouter never move the headline.
  withFacts.sort((a, b) => {
    const x = a.p.scores.intelligence;
    const y = b.p.scores.intelligence;
    if (x === null || y === null) {
      if (x !== null) return -1;
      if (y !== null) return 1;
      return effortLevel(b.p.effort) - effortLevel(a.p.effort);
    }
    return (
      y - x ||
      (a.cost ?? Infinity) - (b.cost ?? Infinity) ||
      effortLevel(b.p.effort) - effortLevel(a.p.effort)
    );
  });
  return withFacts.map(({ p, facts }) => ({
    profileId: p.id,
    effort: p.effort,
    ...facts,
    stepsRun: p.stepsRun,
    firstPassSteps: p.firstPassSteps,
  }));
}

/**
 * When 10db first saw the model: its earliest profile. A model with no profile (one its runtime cannot run, or
 * one only an account's list names) has nothing to date it by: an account's last read moves on every refresh.
 */
function firstSeen(profiles: readonly ModelProfileDto[]): string | null {
  return profiles.map((p) => p.createdAt).sort()[0] ?? null;
}

/** The harness an account's models run on: its kind's first, or null when no harness runs the kind. */
function firstHarness(account: { readonly kind: SupportedAccountKind }): Provider | null {
  return harnessesOf(account.kind)[0] ?? null;
}

/**
 * One row per canonical model: what the maker publishes, joined with where 10db can run it.
 *
 * Every effort's profile and every account offering the model merge into its row, which takes its scores from
 * the strongest scored effort. A model no account offers and that has no status (a seeded alias, or one no
 * account lists any more) is not listed. A model only an account with no list yet is assumed to offer is listed
 * Unknown: that account's own list has not confirmed it. A model an account lists that its runtime cannot run
 * has no profile, and is listed Not runnable.
 */
export function buildModelRows(input: ModelRowsInput): ModelRowDto[] {
  const { catalogue } = input;
  // An account no harness runs offers no agent model, so it never counts as a place to run one.
  const live = new Map(
    input.accounts.filter((a) => !a.archived && firstHarness(a) !== null).map((a) => [a.id, a]),
  );
  const offers = input.offers.filter((o) => live.has(o.accountId));
  const listing = new Set(offers.map((o) => o.accountId));
  const withoutList = [...live.values()].filter((a) => !listing.has(a.id));

  const models = [
    ...new Set([...input.profiles.map((p) => p.model), ...offers.map((o) => o.model)]),
  ];
  const rows: ModelRowDto[] = [];
  for (const model of models.sort()) {
    const profiles = input.profiles.filter((p) => p.model === model);
    const offered = offers.filter((o) => o.model === model);
    const described = profiles.find((p) => p.maker !== null) ?? null;
    const providerOfAccount = (id: AccountId): Provider | null => {
      const account = live.get(id);
      return account === undefined ? null : firstHarness(account);
    };

    // An account with no list is assumed to run its maker's models that are not retired.
    const assumedEntry: CatalogueModel | null =
      described === null || catalogue === null
        ? null
        : joinModel(model, described.provider, catalogue);
    const assumedOn =
      described !== null &&
      described.maker === RUNTIME_MAKER[described.provider] &&
      assumedEntry !== null &&
      !assumedEntry.deprecated
        ? withoutList.filter((a) => firstHarness(a) === described.provider)
        : [];

    const profileStatus = profiles.find((p) => p.status !== null)?.status ?? null;
    if (profileStatus === null && offered.length === 0 && assumedOn.length === 0) continue;

    const refused =
      catalogue !== null &&
      profiles.length === 0 &&
      offered.every((o) => {
        const provider = providerOfAccount(o.accountId);
        return (
          provider !== null &&
          runnability(
            o.model,
            provider,
            catalogue,
            live.get(o.accountId)?.kind === AccountKind.OpenRouter,
          ) === 'refused'
        );
      });
    const status = profileStatus ?? (refused ? ModelStatus.NotRunnable : ModelStatus.Unknown);

    const firstOffer = offered[0];
    const lookupProvider =
      described?.provider ?? (firstOffer ? providerOfAccount(firstOffer.accountId) : null);
    const entry =
      catalogue === null || lookupProvider === null
        ? null
        : joinModel(model, lookupProvider, catalogue);

    const available = [
      ...offered.filter((o) => !o.unusable).map((o) => o.accountId),
      ...assumedOn.map((a) => a.id),
    ];
    const availableOn = [...new Set(available)];
    const kinds = new Set(
      availableOn.map((id) => live.get(id)?.kind).filter((k) => k !== undefined),
    );
    const { account } = input;
    const accountOffers = account
      ? input.offers.filter((o) => o.accountId === account.id)
      : undefined;
    const accountProvider = account ? (firstHarness(account) ?? undefined) : undefined;
    const offeredToAccount =
      accountOffers !== undefined &&
      (accountOffers.length === 0
        ? profiles.some((p) => p.provider === accountProvider)
        : accountOffers.some((o) => o.model === model && !o.unusable));
    const measured = {
      openRouter: input.openRouter?.get(model) ?? [],
      provider: account === undefined ? null : speedProviderFor(account.kind),
      now: input.now,
    };
    const efforts = listEfforts(
      offeredToAccount && accountProvider !== undefined
        ? offeredProfiles(profiles, accountOffers, accountProvider)
        : profiles,
      // A model the account does not offer, or offers unusably, keeps the maker's price.
      offeredToAccount ? accountOffers : undefined,
      measured,
    );
    const first = efforts[0];
    // Only the Max effort can carry OpenRouter's Coding and Agentic, so the row reads them there.
    const max = efforts.find((e) => e.effort === Effort.Max);

    // Speed is the model's: OpenRouter's, else Artificial Analysis's from the first effort or any profile.
    const speed = modelSpeed({
      ...measured,
      aaSpeed:
        first?.outputTokensPerSecond ??
        profiles.find((p) => p.outputTokensPerSecond !== null)?.outputTokensPerSecond ??
        null,
    });
    rows.push({
      model,
      name: entry?.name ?? model,
      maker: described?.maker ?? entry?.maker ?? null,
      family: described?.family ?? entry?.family ?? null,
      tier: profiles.find((p) => p.tier !== null)?.tier ?? null,
      status,
      availableOn,
      providers: [...kinds].sort(),
      inputPrice: described?.inputPrice ?? null,
      outputPrice: described?.outputPrice ?? null,
      intelligence: first?.intelligence ?? null,
      costPerTaskUsd: first?.costPerTaskUsd ?? null,
      outputTokensPerSecond: speed.tokensPerSecond,
      coding: first?.coding ?? max?.coding ?? null,
      agentic: first?.agentic ?? max?.agentic ?? null,
      sources: {
        intelligence: first?.sources.intelligence ?? null,
        coding:
          first?.coding === null ? (max?.sources.coding ?? null) : (first?.sources.coding ?? null),
        agentic:
          first?.agentic === null
            ? (max?.sources.agentic ?? null)
            : (first?.sources.agentic ?? null),
        costPerTask: first?.sources.costPerTask ?? null,
        speed: speed.source,
      },
      speedProvider: speed.provider,
      efforts,
      stepsRun: profiles.reduce((sum, p) => sum + p.stepsRun, 0),
      firstSeenAt: firstSeen(profiles),
    });
  }
  return rows;
}
