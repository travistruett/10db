# The Gateway MCP sign-in follow-up closes with the Gateway kind

- **Date:** 2026-12-14
- **Amends:** `decisions/2026-11-14-mcp-sign-ins-stay-in-each-agents-own-store.md`

## Decision

The "Claude Gateway" bullet of `decisions/2026-11-14-mcp-sign-ins-stay-in-each-agents-own-store.md`, and the
follow-up task it names, close with no code.

- The Gateway account kind is removed (`decisions/2026-11-21-accounts-store-their-harness.md`), and a database
  that still holds one refuses to start the daemon.
- No account's launch sets `ANTHROPIC_BASE_URL`. It is a billing switch: `environment/session-env.ts` strips it
  from the login env, and no branch of `environment/launch.ts` sets it. So no 10db session sends requests to a
  gateway's address with the builder's shared keychain entry in reach.
- A Gateway account kind, or any account kind with a custom base URL, that comes back decides its MCP sign-ins
  before it ships. Either a live row proves the plan login's bearer never reaches its base URL, so it may read
  the shared entry as an API-key or Bedrock session does, or it keeps an entry of its own that the builder signs
  in per account, as a Claude plan account on a folder of its own does.

## Why

There is no Gateway session left to connect an OAuth server in, or to watch for the plan's bearer. The follow-up
the 2026-11-14 bullet named was filed again after the kind was gone; this record stops it being filed a third
time, and keeps its question attached to any kind that brings a custom base URL back.

Turned down:

- Bringing the Gateway kind back to close the follow-up. That reverses
  `decisions/2026-11-21-accounts-store-their-harness.md` for an alpha with no Gateway users.
- Editing the 2026-11-14 record in place. Its Gateway bullet is a choice, not a statement of fact about the code,
  so it is amended rather than corrected.
