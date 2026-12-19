import {
  LinearVia,
  McpSignInState,
  harnessesOf,
  type Provider,
  type AccountId,
  type SupportedAccountKind,
  type ProjectId,
} from '@10db/contracts';
import { getProject, listAccounts } from '@10db/db';
import { harnessReadsServer, type McpSignIns } from '../accounts';
import { drivenBy10db, usesClaudeAiConnectors } from '../environment';
import type { StateStore } from '../events';
import type { YourMcpPlan } from '../session-setup';
import {
  connectorOffNote,
  isLinearConnector,
  isLinearServer,
  type LinearSignInRow,
} from '../linear';

/** A row the Connect Linear button settles has no note; only a row 10db can't read says why. */
const NOT_CHECKED = 'Your Linear sign-in is checked when the agent first uses it.';
const NOT_READ = "Couldn't read this account's claude.ai connectors.";

/**
 * How each agent account reaches Linear, from reads that already exist: the claude.ai connectors a plan
 * session last read, the builder's configured servers whose host is `mcp.linear.app`, and a Codex account's
 * sign-in to one. It never starts a connector probe.
 */
export function createLinearSignIns(deps: {
  readonly state: StateStore;
  readonly plan: () => YourMcpPlan;
  readonly mcpSignIns: Pick<McpSignIns, 'list'>;
  /** The connector names an account last read: undefined when never read, null when the read failed. */
  readonly connectorNames: (account: {
    readonly id: AccountId;
    readonly kind: SupportedAccountKind;
    readonly harness: Provider;
  }) => readonly string[] | null | undefined;
  /** The connectors a project's sessions leave out. */
  readonly connectorsOff: (projectId: ProjectId) => readonly string[];
  /** Whether the project has a saved Linear key, which is then its whole Linear connection. */
  readonly keyed: (projectId: ProjectId) => boolean;
}): {
  /**
   * With a project, each row is how the account reaches Linear in that project's sessions: the project's own
   * account through its key while it has one, unless the read is `withoutKey`.
   */
  list(
    projectId?: ProjectId,
    options?: { readonly withoutKey?: true },
  ): Promise<{ rows: LinearSignInRow[] }>;
} {
  return {
    async list(projectId, options) {
      const off = new Set(projectId === undefined ? [] : deps.connectorsOff(projectId));
      const linear = Object.entries(deps.plan().remote).filter(([, remote]) =>
        isLinearServer(remote.url),
      );
      /** The Linear servers an account's agent reads: Claude Code's file and plugins, or Codex's file. */
      const serversOf = (harness: Provider): string[] =>
        linear
          .filter(([, remote]) => harnessReadsServer(harness, remote.key))
          .map(([name]) => name);
      const accounts = listAccounts(deps.state.db).flatMap((account) => {
        const harness = harnessesOf(account.kind)[0];
        return harness === undefined ? [] : [{ ...account, harness }];
      });
      const drivenRows = accounts.some(
        (a) => drivenBy10db(a.harness) && serversOf(a.harness).length > 0,
      )
        ? (await deps.mcpSignIns.list()).rows
        : [];
      const keyedAccount =
        projectId !== undefined && options?.withoutKey !== true && deps.keyed(projectId)
          ? getProject(deps.state.db, projectId).accountId
          : null;
      const rows = accounts.map((account): LinearSignInRow => {
        const servers = serversOf(account.harness);
        const base = {
          accountId: account.id,
          accountLabel: account.label,
          unchecked: false,
          serverKey: null,
        };
        // A project's key is its whole Linear connection: the account's sign-in and connectors play no part.
        if (account.id === keyedAccount)
          return { ...base, via: LinearVia.Server, signedIn: true, note: null, keyed: true };
        if (drivenBy10db(account.harness)) {
          const own = drivenRows.filter(
            (r) => r.accountId === account.id && servers.includes(r.name),
          );
          // With no Linear server configured or approved, there is nothing to sign in to yet.
          if (own.length === 0)
            return { ...base, via: LinearVia.None, signedIn: null, note: null, serverKey: null };
          return {
            ...base,
            via: LinearVia.Server,
            // Only a read that says so is a yes or a no: a status that couldn't be read, or a sign-in under
            // way or ended in error, leaves it unknown, and nothing is held for it.
            signedIn: own.some((r) => r.state === McpSignInState.SignedIn)
              ? true
              : own.every((r) => r.state === McpSignInState.NotSignedIn)
                ? false
                : null,
            note: null,
            serverKey: own[0]?.key ?? null,
          };
        }
        if (usesClaudeAiConnectors(account.harness, account.kind)) {
          const names = deps.connectorNames(account);
          const linearNames = names?.filter((name) => /linear/i.test(name)) ?? [];
          if (linearNames.some((name) => !off.has(name)))
            return { ...base, via: LinearVia.Connector, signedIn: null, note: null };
          if (servers.length > 0)
            return { ...base, via: LinearVia.Server, signedIn: null, note: null };
          // With no list read, the off list itself says whether the connector would be left out.
          const switchedOff = Array.isArray(names)
            ? linearNames.length > 0
            : [...off].some(isLinearConnector);
          if (switchedOff)
            return {
              ...base,
              via: LinearVia.None,
              signedIn: null,
              note: connectorOffNote(account.label),
              connectorOff: true,
            };
          const note = names === undefined ? NOT_CHECKED : names === null ? NOT_READ : null;
          return {
            ...base,
            via: LinearVia.None,
            signedIn: null,
            note,
            unchecked: names === undefined || names === null,
          };
        }
        return servers.length > 0
          ? { ...base, via: LinearVia.Server, signedIn: null, note: null }
          : { ...base, via: LinearVia.None, signedIn: null, note: null };
      });
      return { rows };
    },
  };
}
