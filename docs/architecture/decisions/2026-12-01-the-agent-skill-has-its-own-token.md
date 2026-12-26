# The agent skill has its own token

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-12-01-the-builder-can-delegate-card-kinds-to-a-coordinating-agent.md`
- **Amended by:** `decisions/2026-12-01-the-agent-skill-reaches-only-the-routes-it-names.md`, for the table of refused routes
- **Amended by:** `decisions/2026-12-25-the-windows-token-is-never-on-the-disk.md`, for where the window's token is kept and who else sends the skill's
- **Amended by:** `decisions/2026-12-26-a-paired-device-connects-review-links-and-keeps-the-mac-awake.md`, for the routes that refuse anything but the window

## Decision

The 10db-task skill calls the daemon with a token of its own, never the window's.

- **The token.** At each start the daemon makes a fresh random token and writes it to
  `<data dir>/agent-skill-token` (0600), named by `AGENT_SKILL_TOKEN_FILE` in `packages/contracts/src/agent-skill.ts`.
  `writeRuntimeFiles` writes it after it removes the old `daemon.json` and before it writes the new one, so a reader
  never pairs a new token with a stale port. It is not kept across restarts: the skill reads it on every call.
- **The principal.** A bearer that matches it on the main listener is the `agent_skill` credential and principal
  (`apps/daemon/src/api/credential.ts`). The auth matrix passes it on the API route class only: `/health` passes,
  pairing and the served app answer 404, and the builder MCP, screen claims and stream tickets refuse it. On the
  share listener the token is never compared. On the API it reaches, `apps/daemon/src/api/agent-skill-access.ts`
  answers 403 to it on every builder-side route the table names: sharing and paired devices (the sharing state, turning
  sharing on or off, whether this Mac stays awake for its devices, the pairing code, the device list and revoking a
  device), the dev UI's connection, the trust and agent settings (trust, MCP approvals and sign-ins, Connect for
  Linear and Figma, lane permissions, the skill's own setting, the judge, project trust and its Production list,
  standing grants and precedents, network hosts, and Run These Now), a chat's settings (Full access among them), and
  a window's screen results. It decides by the route Hono matched, never by the path asked for, so no parameter opens
  a gap. Sharing's certificate, connect and stay-reachable, and the review router's connect, test and disconnect,
  refuse anything but the window (`this_mac`); the review router's status holds no credential, and the skill may
  read it. `fromBuilder` is false for the skill's token, so review links and delegation refuse it as they refuse any
  agent.
- **Who answers.** `answererOfRequest` decides by credential alone: a call is the builder's only when it sends
  `x-10db-answerer: builder` with the window's token or a paired device's. The skill's token is an agent's whatever
  headers it sends. `x-10db-skill-version` no longer bears on who answered; the daemon still compares it with the
  version it ships.
- **The skill.** `connectionFrom` reads `daemon.json` and `agent-skill-token`, never `ui-token`. With no token file
  (an app older than the skill) it says 10db isn't running or is older than the skill, and to open or restart the app.

This replaces the rule in the amended record that a call carrying the skill's version header is an agent's.

## Why

The skill read the window's `ui-token` and told the daemon it was an agent by a header. A raw call with the same token
and the builder header still counted as the builder, so the line between the builder and a coordinating agent was a
header the caller chose. A credential of the skill's own lets the daemon tell them apart by what was presented.

A token made per start matches `ui-token` and costs nothing: the skill holds no state between calls.

A credential the skill holds must not mint a device token that counts as the builder (a pairing code, then
`POST /devices/pair`), nor approve what only the builder approves.

Turned down:

- Keeping the version header as a second sign of an agent. With its own token the skill needs no header to be an
  agent, and a window that ever sends the header should not lose the builder's voice by it.
- Keeping the token across restarts, as the dev UI's is. Nothing outside the skill's own call holds it.

Not closed here: a hand-made call with the window's own `ui-token` and the builder header still counts as the
builder. Binding a builder answer to the window itself (its origin, or a secret only the webview holds) needs its own
design.
