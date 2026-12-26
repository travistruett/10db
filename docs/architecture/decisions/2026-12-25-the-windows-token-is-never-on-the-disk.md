# The window's token is never on the disk

- **Date:** 2026-12-25
- **Amends:** `decisions/2026-12-01-the-agent-skill-has-its-own-token.md`,
  `decisions/2026-12-01-the-agent-skill-reaches-only-the-routes-it-names.md`,
  `decisions/2026-12-14-the-builder-mcp-is-the-one-channel.md`, `decisions/2026-10-29-builder-mcp-endpoint.md`,
  `decisions/2026-10-29-dev-ui-over-the-factory.md`
- **Amended by:** `decisions/2026-12-25-an-agents-tools-are-the-commands.md`, for `/builder/mcp`, now gone

## Decision

The token that counts as the builder is held in memory by the installed app and the daemon it started, and nowhere else.

- The app makes a token each time it spawns a daemon, sets `TENDB_WINDOW_TOKEN_STDIN=1` and writes the token as the first
  line of the daemon's stdin. The daemon exits 1 when no usable line comes within 10 s, naming no value.
- The window gets the token through `daemon_connection`, only while that child runs and `daemon.json` names its pid. For
  another live daemon the window waits and says so.
- `ui-token` is still written, with the agents' token in it, so a program that reads it goes on working as an agent.
- The builder MCP bridge sends the agents' token. `/builder/mcp` takes it, and each tool is held to the route it stands
  for in `AGENT_SKILL_ALLOWED`. So that no tool is lost, the list gains the endpoint itself (starting a Shape has no other
  route), listing proposals, and retiring and withdrawing a record. Accepting a proposal stays the builder's.
- A decision or principle an agent records, supersedes, retires or withdraws names the agent, and takes effect at once as
  before. In a session of 10db's own, what the builder allowed on a card is the builder's.
- A daemon run from source, or watched with `TENDB_EXTERNAL_DAEMON=1`, writes the window's token to `ui-token` as before.
- The dev UI over the installed app (`pnpm dev:factory`) reads `ui-token`, so it acts as an agent: no builder-only
  writes, no live events, and only the reads on the list, so most of its views don't load.

## Why

`ui-token` was a file any program the builder runs can read, and a call with it and the builder's header counted as the
builder. An agent that wanted to help could approve its own card without knowing it had crossed a line.

This stops an agent that is mistaken or misled. It doesn't stop a hostile program running as the builder: that can
write the database, start a daemon of its own or drive the screen. A lane is contained by its sandbox, which hides the
data directory, not by this.

Turned down:

- **A token per app launch.** It would outlive a crashed daemon, and the window could send it to whatever took the port.
- **An environment variable.** Other programs of the same user can read a process's environment.
- **A second key beside `ui-token`, sent in a header of its own.** The same guarantee for more code: the web client
  would change, and every check of the builder would read two values.
