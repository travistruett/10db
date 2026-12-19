import type { YourSessionServer } from '../sessions';

/** Linear's hosted MCP server, the only place a project's key is sent as an MCP credential. */
const LINEAR_MCP_URL = 'https://mcp.linear.app/mcp';

/** The name the key's server has in a session, so its tools are `mcp__linear__<tool>`. */
const LINEAR_KEY_SERVER = 'linear';

/**
 * A project's Linear key as the one Linear server of a reporter session. Linear's MCP server takes a personal
 * API key as a bearer token. The entry rides the session's MCP config, which the harnesses take over a control
 * channel or stdin, never a command line.
 */
export function linearKeyServer(apiKey: string): Readonly<Record<string, YourSessionServer>> {
  return {
    [LINEAR_KEY_SERVER]: {
      connect: {
        type: 'http',
        url: LINEAR_MCP_URL,
        headers: { Authorization: `Bearer ${apiKey}` },
      },
      claudeName: null,
      claudeOAuth: null,
      codex: {
        enabledTools: null,
        disabledTools: [],
        startupTimeoutSec: null,
        toolTimeoutSec: null,
        oauth: null,
        scopes: null,
        oauthResource: null,
        unused: [],
      },
    },
  };
}
