# An account without connectors says why

- **Date:** 2026-12-14
- **Amends:** `decisions/2026-11-14-claude-ai-connectors-are-relayed-under-strict-mcp-config.md`

## Decision

Only a Claude plan session gets connectors. A project's Trust says, for every other account kind, why it has
none and to use the service's MCP server instead.

- **API key, Bedrock and OpenRouter.** They get no claude.ai connectors by any route, and 10db does not lend a
  keyed session the claude.ai login of a plan account.
- **Codex.** `features.apps` stays off, so a Codex session gets none of the ChatGPT account's apps. They can be
  turned on once it is shown that 10db's guard sees every app tool call.

## Why

- A connector is reached with the claude.ai login of the session that calls it, through Claude Code's
  `claudeai-proxy` entry. A keyed session has no such login, and Claude Code offers no connectors on a
  third-party provider.
- A project's account is the builder's billing line and the identity its sessions act as. Borrowing another
  account's login would have a session act on services as an account the project was not given.
- A connector or an app can write to a live service. That is a hard limit, so a call the guard does not see
  would skip the judge. Whether Codex runs the guard's hook for an app call has not been shown, and Codex has
  apps on by default, so keeping them off is a restriction of 10db's own that lasts only until it is.
- An MCP server for the same service works on every account kind today, and every call to it is judged.
