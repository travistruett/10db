import { harnessesOf, type Provider } from '@10db/contracts';
import { listAccounts } from '@10db/db';
import { harnessReadsServer, type McpSignIns } from '../accounts';
import { drivenBy10db } from '../environment';
import type { StateStore } from '../events';
import type { YourMcpPlan } from '../session-setup';

/**
 * What a read of each account's sign-in to one service starts from: the builder's remote servers on its host,
 * the accounts with their agent, and 10db's own sign-in rows, asked only when an agent 10db drives reads one.
 */
export async function signInReads(
  deps: {
    readonly state: StateStore;
    readonly plan: () => YourMcpPlan;
    readonly mcpSignIns: Pick<McpSignIns, 'list'>;
  },
  isService: (url: string) => boolean,
) {
  const remotes = Object.entries(deps.plan().remote).filter(([, remote]) => isService(remote.url));
  /** The servers an account's agent reads: Claude Code's file and plugins, or Codex's file. */
  const readBy = (harness: Provider) =>
    remotes.filter(([, remote]) => harnessReadsServer(harness, remote.key));
  const serversOf = (harness: Provider): string[] => readBy(harness).map(([name]) => name);
  const accounts = listAccounts(deps.state.db).flatMap((account) => {
    const harness = harnessesOf(account.kind)[0];
    return harness === undefined ? [] : [{ ...account, harness }];
  });
  const drivenRows = accounts.some(
    (a) => drivenBy10db(a.harness) && serversOf(a.harness).length > 0,
  )
    ? (await deps.mcpSignIns.list()).rows
    : [];
  return { accounts, readBy, serversOf, drivenRows };
}
