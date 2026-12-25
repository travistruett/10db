import { NO_EXTRAS } from '../src/session-setup/your-mcp-entry';
import type { LaneSessionSpec } from '../src/sessions';

type YourServers = NonNullable<LaneSessionSpec['yourMcpServers']>;

/** The builder's servers a lane session launched or reaches, as a session spec takes them. */
export function yourSessionServers(
  connects: Readonly<Record<string, YourServers[string]['connect']>>,
): YourServers {
  return Object.fromEntries(
    Object.entries(connects).map(([name, connect]) => [
      name,
      { connect, claudeName: null, claudeOAuth: null, codex: NO_EXTRAS },
    ]),
  );
}
