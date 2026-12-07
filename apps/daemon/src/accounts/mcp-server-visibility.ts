import { Provider, YourMcpSource, type YourMcpServerKey } from '@10db/contracts';

/**
 * Whether a harness can use a server of the builder's from this key's source. Every session gets the approved
 * servers of every source, and Codex signs in any of them; Claude Code's `/mcp` signs in only what its own
 * config holds.
 */
export function harnessReadsServer(harness: Provider, key: YourMcpServerKey): boolean {
  switch (harness) {
    case Provider.Codex:
      return true;
    case Provider.Claude:
      return !key.startsWith(`${YourMcpSource.CodexConfig}:`);
  }
}
