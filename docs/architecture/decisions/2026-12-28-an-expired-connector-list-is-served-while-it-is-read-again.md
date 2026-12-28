# An expired connector list is served while it is read again

- **Date:** 2026-12-28
- **Amends:** `decisions/2026-11-14-claude-ai-connectors-are-relayed-under-strict-mcp-config.md`, for how long an
  answer is used

## Decision

A list of connectors read before, an empty one included, is given to a session at once, however old it is. Once
it is 10 minutes old, the session's request also starts a probe, and the next session gets what that probe read.
A probe that fails leaves the list as it was for 60 seconds. A refused probe drops it, so the next session says
why it has no connectors. With no list yet, as after the daemon starts, a session still waits for the probe.

## Why

An account with no connectors is told apart from a slow claude.ai only by waiting out the probe's 10 seconds, and
a session after a quiet 10 minutes waited for a probe before its first message went in. The cost is that a
connector added or removed on claude.ai reaches the sessions one start late.

Turned down: a shorter probe deadline for an empty list, which would keep a slow answer as "no connectors".
