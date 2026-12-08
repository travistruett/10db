import type { Provider } from '@10db/contracts';
import { HARNESS_TRAITS } from '../environment';
import { refusedSession } from './refused-session';
import { onProfile } from './agent-profile';
import type { AgentAdapter, AgentSessionSpec } from './types';

/** Why a Plan or chat session of a harness that refuses to run without the lane sandbox doesn't start. */
const NO_SANDBOX_REFUSAL =
  "This Mac has no sandbox for this agent's Plan or chat session, and the agent doesn't run without one.";

/**
 * Whether the spec is a Plan or chat session with no lane sandbox on a harness whose
 * `planWithoutLaneSandbox` is 'refuse'. A Full access chat is the builder's own choice and is not governed by it.
 * The Linear reporter is an explore session too, so a harness that answers 'refuse' refuses its reporter here as
 * well as under `toollessRunsUnsandboxed` in the reporter's preparer.
 */
function refusedWithoutSandbox(spec: AgentSessionSpec): boolean {
  return onProfile(spec, {
    lane: () => false,
    explore: (explore) =>
      (explore.sandbox ?? null) === null &&
      explore.fullAccess === undefined &&
      HARNESS_TRAITS[explore.account.harness].planWithoutLaneSandbox === 'refuse',
  });
}

/**
 * One adapter for the daemon over every agent: each call goes to the adapter of the harness the account
 * runs (`signInHarnessOf`, or `projectHarness` for project work). A new agent is one `Provider` value, a rule for each account kind (`HARNESS_RULES`) and one adapter here.
 */
export function createRoutedAdapter(
  adapters: Readonly<Record<Provider, AgentAdapter>>,
): AgentAdapter {
  const by = (account: { readonly harness: Provider }): AgentAdapter => adapters[account.harness];
  return {
    capabilities: (account, model) => by(account).capabilities(account, model),
    complete: (spec) => by(spec.account).complete(spec),
    open: (spec) =>
      refusedWithoutSandbox(spec)
        ? refusedSession(NO_SANDBOX_REFUSAL)
        : by(spec.account).open(spec),
    probeAccount: (probe) => by(probe).probeAccount(probe),
    startLogin: (login) => by(login).startLogin(login),
    startMcpSignIn: (spec) => by(spec).startMcpSignIn(spec),
    mcpAuthStatus: (spec) => by(spec).mcpAuthStatus(spec),
    takeoverCommand: (spec) => by(spec).takeoverCommand(spec),
    takeoverNotes: (account) => by(account).takeoverNotes(account),
    cachedConnectorNames: (account) => by(account).cachedConnectorNames?.(account),
    readClientUuids: (spec) => by(spec.account).readClientUuids(spec),
    stop: async () => {
      await Promise.all(
        Object.values(adapters).map((adapter) => adapter.stop?.() ?? Promise.resolve()),
      );
    },
  };
}
