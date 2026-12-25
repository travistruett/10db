import {
  FigmaVia,
  McpSignInState,
  type Provider,
  type AccountId,
  type SupportedAccountKind,
  type FigmaSignInRowDto,
  type FigmaSignInsDto,
} from '@10db/contracts';
import type { McpSignIns } from '../accounts';
import { drivenBy10db, usesClaudeAiConnectors } from '../environment';
import type { StateStore } from '../events';
import type { YourMcpPlan } from '../session-setup';
import { signInReads } from './sign-in-reads';

const FIGMA_HOST = 'mcp.figma.com';

/** Whether a remote server's url is Figma's own host. */
export function isFigmaServer(url: string): boolean {
  try {
    return new URL(url).host === FIGMA_HOST;
  } catch {
    return false;
  }
}

/**
 * How each agent account reaches Figma, from reads that already exist: the claude.ai connectors a plan
 * session last read, the builder's configured servers whose host is `mcp.figma.com`, and a Codex account's
 * sign-in to one. It never starts a connector probe.
 */
export function createFigmaSignIns(deps: {
  readonly state: StateStore;
  readonly plan: () => YourMcpPlan;
  readonly mcpSignIns: Pick<McpSignIns, 'list'>;
  /** The connector names an account last read: undefined when never read, null when the read failed. */
  readonly connectorNames: (account: {
    readonly id: AccountId;
    readonly kind: SupportedAccountKind;
    readonly harness: Provider;
  }) => readonly string[] | null | undefined;
}): { list(): Promise<FigmaSignInsDto> } {
  return {
    async list() {
      const { accounts, serversOf, drivenRows } = await signInReads(deps, isFigmaServer);
      const rows = accounts.map((account): FigmaSignInRowDto => {
        const servers = serversOf(account.harness);
        const base = {
          accountId: account.id,
          accountLabel: account.label,
          unchecked: false,
          serverKey: null,
        };
        if (drivenBy10db(account.harness)) {
          const own = drivenRows.filter(
            (r) => r.accountId === account.id && servers.includes(r.name),
          );
          if (own.length === 0) return { ...base, via: FigmaVia.None, signedIn: null };
          // Null while a status is unread or a sign-in is under way: neither is "not signed in".
          const signedIn = own.some((r) => r.state === McpSignInState.SignedIn)
            ? true
            : own.every((r) => r.state === McpSignInState.NotSignedIn)
              ? false
              : null;
          return { ...base, via: FigmaVia.Server, signedIn, serverKey: own[0]?.key ?? null };
        }
        if (usesClaudeAiConnectors(account.harness, account.kind)) {
          const names = deps.connectorNames(account);
          if (names?.some((name) => /figma/i.test(name)) === true)
            return { ...base, via: FigmaVia.Connector, signedIn: null };
          if (servers.length > 0) return { ...base, via: FigmaVia.Server, signedIn: null };
          return {
            ...base,
            via: FigmaVia.None,
            signedIn: null,
            unchecked: names === undefined || names === null,
          };
        }
        return {
          ...base,
          via: servers.length > 0 ? FigmaVia.Server : FigmaVia.None,
          signedIn: null,
        };
      });
      return { rows };
    },
  };
}
