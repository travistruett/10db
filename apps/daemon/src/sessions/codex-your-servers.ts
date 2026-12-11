import { YourMcpServer } from '../sandbox';
import type { AgentSessionCore, YourSessionServer } from './types';

/** The calls of every server go to the guard's hook, so the server's own approval prompt is skipped. */
const APPROVAL_MODE = 'approve';

/**
 * What `~/.codex/config.toml` sets that only Codex applies, as the entry's own keys, where set: tool filters,
 * timeouts, and a remote server's public sign-in client, scopes and resource. Only a remote entry sets those, and
 * its `oauth` table's other keys (a client secret among them) never reach a session.
 */
export function codexKeys(codex: YourSessionServer['codex']): Record<string, unknown> {
  const client = codex.oauth ?? {};
  const oauth = {
    ...(client.clientId === undefined ? {} : { client_id: client.clientId }),
    ...(client.callbackPort === undefined ? {} : { callback_port: client.callbackPort }),
    ...(client.callbackUrl === undefined ? {} : { callback_url: client.callbackUrl }),
  };
  return {
    ...(codex.enabledTools === null ? {} : { enabled_tools: [...codex.enabledTools] }),
    ...(codex.disabledTools.length === 0 ? {} : { disabled_tools: [...codex.disabledTools] }),
    ...(codex.startupTimeoutSec === null ? {} : { startup_timeout_sec: codex.startupTimeoutSec }),
    ...(codex.toolTimeoutSec === null ? {} : { tool_timeout_sec: codex.toolTimeoutSec }),
    ...(Object.keys(oauth).length === 0 ? {} : { oauth }),
    ...(codex.scopes === null ? {} : { scopes: [...codex.scopes] }),
    ...(codex.oauthResource === null ? {} : { oauth_resource: codex.oauthResource }),
  };
}

/**
 * The `oauth` block of a `~/.claude.json` entry as Codex's keys: the client id and callback port, and the
 * scopes as a list. `authServerMetadataUrl` has no Codex key: Codex's `authorization_server_issuer` applies
 * only to an `ema_auth` server. `xaa` is enterprise identity-provider access, which Codex has only as
 * `ema_auth`. Both are left out, and Settings names them.
 */
export function oauthKeys(oauth: YourSessionServer['claudeOAuth']): Record<string, unknown> {
  if (oauth === null) return {};
  const client = {
    ...(oauth.clientId === undefined ? {} : { client_id: oauth.clientId }),
    ...(oauth.callbackPort === undefined ? {} : { callback_port: oauth.callbackPort }),
  };
  return {
    ...(Object.keys(client).length === 0 ? {} : { oauth: client }),
    ...(oauth.scopes === undefined ? {} : { scopes: oauth.scopes.split(/\s+/).filter(Boolean) }),
  };
}

/**
 * The builder's own MCP servers as Codex's `mcp_servers` entries. A stdio server is 10db's launch from the
 * builder's home through `env -i`, so it gets no `env` block, which Codex would merge over its own
 * environment. Its tool filters and timeouts from `config.toml` apply here.
 */
export function codexYourServers(
  spec: Pick<AgentSessionCore, 'yourMcpServers'>,
): Record<string, Record<string, unknown>> {
  const servers: Record<string, Record<string, unknown>> = {};
  for (const [name, { connect, codex, claudeOAuth }] of Object.entries(spec.yourMcpServers)) {
    if (connect instanceof YourMcpServer) {
      const { command, args } = connect.launch();
      servers[name] = {
        command,
        args: [...args],
        default_tools_approval_mode: APPROVAL_MODE,
        ...codexKeys(codex),
      };
    } else {
      servers[name] = {
        url: connect.url,
        ...(connect.headers === null ? {} : { http_headers: { ...connect.headers } }),
        ...oauthKeys(claudeOAuth),
        default_tools_approval_mode: APPROVAL_MODE,
        ...codexKeys(codex),
      };
    }
  }
  return servers;
}
