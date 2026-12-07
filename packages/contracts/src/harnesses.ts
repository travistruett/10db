import { z } from 'zod';
import { AccountKind, type SupportedAccountKind } from './accounts';
import { InvalidError } from './errors';
import { AccountId } from './ids';
import { Provider } from './states';

/** What the builder reads for each harness. */
export const HARNESS_LABEL = {
  [Provider.Claude]: 'Claude Code',
  [Provider.Codex]: 'Codex',
} as const satisfies Record<Provider, string>;

/** Why a harness can't run on an account kind: the provider's terms, no way to run it, or the builder's own call. */
export const HarnessLimit = {
  Terms: 'terms',
  Unsupported: 'unsupported',
  NotChosen: 'not_chosen',
} as const;
export type HarnessLimit = (typeof HarnessLimit)[keyof typeof HarnessLimit];

export type HarnessRule =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly limit: HarnessLimit; readonly why: string };

const ALLOWED = { allowed: true } as const;

/**
 * Which harness may run on which account kind. Every pair is decided here, the store and the launcher both
 * enforce it, and the first allowed harness in a kind's row is its default. The `unsupported` and `not_chosen`
 * rows come from the accounts-and-harnesses spec, "Calls you might disagree with".
 */
export const HARNESS_RULES = {
  [AccountKind.ClaudeSubscription]: {
    [Provider.Claude]: ALLOWED,
    // Anthropic's Claude Code legal-and-compliance page: a Claude plan's login is for Claude Code.
    [Provider.Codex]: {
      allowed: false,
      limit: HarnessLimit.Terms,
      why: "Anthropic's terms allow a Claude plan's login only in Claude Code.",
    },
  },
  [AccountKind.AnthropicApiKey]: {
    [Provider.Claude]: ALLOWED,
    [Provider.Codex]: {
      allowed: false,
      limit: HarnessLimit.Unsupported,
      why: "Codex doesn't run Claude models on an Anthropic key.",
    },
  },
  [AccountKind.Bedrock]: {
    [Provider.Claude]: ALLOWED,
    [Provider.Codex]: {
      allowed: false,
      limit: HarnessLimit.Unsupported,
      why: "Codex reaching Claude on Bedrock isn't verified.",
    },
  },
  [AccountKind.CodexSignin]: {
    [Provider.Codex]: ALLOWED,
    [Provider.Claude]: {
      allowed: false,
      limit: HarnessLimit.Unsupported,
      why: "Claude Code can't sign in with a ChatGPT plan.",
    },
  },
  [AccountKind.OpenRouter]: {
    [Provider.Codex]: ALLOWED,
    [Provider.Claude]: {
      allowed: false,
      limit: HarnessLimit.NotChosen,
      why: 'Claude Code on OpenRouter is left out by your call.',
    },
  },
} as const satisfies Readonly<
  Record<SupportedAccountKind, Readonly<Record<Provider, HarnessRule>>>
>;

/** The kind's allowed harnesses in table order; the first is its default. */
export function harnessesOf(kind: SupportedAccountKind): readonly Provider[] {
  const row: Readonly<Record<Provider, HarnessRule>> = HARNESS_RULES[kind];
  const order = Object.keys(row);
  return Object.values(Provider)
    .filter((harness) => row[harness].allowed)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

export function harnessRule(kind: SupportedAccountKind, harness: Provider): HarnessRule {
  const row: Readonly<Record<Provider, HarnessRule>> = HARNESS_RULES[kind];
  return row[harness];
}

/** The harness an account's own errands run on: sign-in, identity probe, model list, MCP sign-ins. Its kind's first. */
export function signInHarnessOf(kind: SupportedAccountKind): Provider {
  const first = harnessesOf(kind)[0];
  if (first === undefined) throw new InvalidError(`no harness runs ${kind} yet`);
  return first;
}

/** The kind's first harness; null when the kind has none, which the table does not allow today. */
export function harnessOf(account: { readonly kind: SupportedAccountKind }): Provider | null {
  return harnessesOf(account.kind)[0] ?? null;
}

/** The harness, or InvalidError `no harness runs ${label} yet` (the store's and the launcher's refusal). */
export function requireHarness(account: {
  readonly kind: SupportedAccountKind;
  readonly label: string;
}): Provider {
  const harness = harnessOf(account);
  if (harness === null) throw new InvalidError(`no harness runs ${account.label} yet`);
  return harness;
}

/** The harness a project chose for each account it runs on; an account with no entry runs its kind's first. */
export const ProjectHarnesses = z.record(AccountId, z.enum(Provider));
export type ProjectHarnesses = z.infer<typeof ProjectHarnesses>;

/**
 * The harness `project` runs on `account`: its entry for the account when `harnessRule` allows it, else the
 * kind's first (a stored pair a later release refuses falls back here, the same for every reader). Null when
 * the kind has none.
 */
export function projectHarness(
  project: { readonly harnesses: ProjectHarnesses },
  account: { readonly id: AccountId; readonly kind: SupportedAccountKind },
): Provider | null {
  const chosen = project.harnesses[account.id];
  if (chosen !== undefined && harnessRule(account.kind, chosen).allowed) return chosen;
  return harnessesOf(account.kind)[0] ?? null;
}

/** Same, or InvalidError `no harness runs <label> yet` when the kind has none. */
export function requireProjectHarness(
  project: { readonly harnesses: ProjectHarnesses },
  account: {
    readonly id: AccountId;
    readonly kind: SupportedAccountKind;
    readonly label: string;
  },
): Provider {
  const harness = projectHarness(project, account);
  if (harness === null) throw new InvalidError(`no harness runs ${account.label} yet`);
  return harness;
}

/** What the Harness section offers: each harness, and for each account whether it can run it. */
export interface HarnessChoice {
  readonly harness: Provider;
  readonly label: string;
  readonly accounts: readonly {
    readonly accountId: AccountId;
    readonly rule: HarnessRule;
  }[];
}

/** Every harness with the verdict for each live account, in `Provider` order. */
export function harnessChoices(
  accounts: readonly {
    readonly id: AccountId;
    readonly kind: SupportedAccountKind;
    readonly archived: boolean;
  }[],
): readonly HarnessChoice[] {
  return Object.values(Provider).map((harness) => ({
    harness,
    label: HARNESS_LABEL[harness],
    accounts: accounts
      .filter((account) => !account.archived)
      .map((account) => ({
        accountId: account.id,
        rule: harnessRule(account.kind, harness),
      })),
  }));
}
